import NextAuth, { CredentialsSignin } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";
import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sessionRenewal, sessionRevoked, sessionUser } from "@/lib/session";
import { clientAddress } from "@/lib/login-throttle";
import { checkLogin, DEVICE_COOKIE, deviceToken } from "@/server/account-security";
import { oidcConfigFromEnv, passwordLoginEnabled, resolveSsoUser } from "@/lib/sso";

const providers: Provider[] = [];

/** Grund der Ablehnung für die Login-Maske (code in der Antwort): credentials, locked, code_required, code_invalid */
class LoginRejected extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

// E-Mail/Passwort, außer per AUTH_PASSWORD_LOGIN=false abgeschaltet (nur mit SSO, #101)
if (passwordLoginEnabled()) providers.push(
  Credentials({
    credentials: { email: {}, password: {}, code: {} },
    authorize: async (creds, req) => {
      const jar = await cookies();
      const res = await checkLogin({
        email: String(creds?.email ?? ""),
        password: String(creds?.password ?? ""),
        code: String(creds?.code ?? ""),
        address: clientAddress(req.headers),
        device: jar.get(DEVICE_COOKIE)?.value,
      });
      if ("error" in res) throw new LoginRejected(res.error);
      const { user } = res;
      jar.set(DEVICE_COOKIE, deviceToken(user), {
        httpOnly: true, sameSite: "lax", path: "/api/auth", maxAge: 180 * 86_400,
        secure: new URL(req.url).protocol === "https:",
      });
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: user.tenantId,
        locale: user.locale,
        superAdmin: user.superAdmin,
      };
    },
  }),
);

// Optionales OIDC/SSO — nur wenn per Env konfiguriert.
const oidc = oidcConfigFromEnv();
if (oidc) providers.push(oidc as unknown as Provider);

const { handlers, auth, signIn, signOut, unstable_update: refreshSession } = NextAuth({
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers,
  callbacks: {
    // SSO meldet nur bestehende Benutzer an (kein Auto-Provisioning).
    async signIn({ user, account }) {
      if (account?.provider === "oidc") {
        return !!(await resolveSsoUser(user?.email));
      }
      return true;
    },
    async jwt({ token, user, account, profile, trigger, session }) {
      // Credentials: user trägt bereits Rolle/Mandant.
      if (user && account?.provider !== "oidc") {
        token.role = user.role;
        token.tenantId = user.tenantId;
        token.locale = user.locale;
        token.superAdmin = user.superAdmin ?? false;
        token.loginAt = Date.now();
      }
      // OIDC-Erstanmeldung: lokalen Benutzer per E-Mail auflösen und dessen
      // Identität (id/Rolle/Mandant) in den Token übernehmen.
      if (account?.provider === "oidc" && user?.email) {
        const local = await resolveSsoUser(user.email);
        if (local) {
          token.sub = local.id;
          token.role = local.role;
          token.tenantId = local.tenantId;
          token.locale = local.locale;
          token.superAdmin = local.superAdmin;
          // Single Logout (#149): id_token für die Abmeldung beim IdP, Kennungen für den Back-Channel-Logout
          token.sso = true;
          token.idToken = account.id_token;
          token.loginAt = Date.now();
          await prisma.user.update({
            where: { id: local.id },
            data: { ssoSub: typeof profile?.sub === "string" ? profile.sub : null, ssoSid: typeof profile?.sid === "string" ? profile.sid : null },
          });
        }
      } else if (!user) {
        // Bestehende Sitzung: Rolle und Mandant frisch aus der Datenbank. Beendet, wenn der Benutzer gelöscht,
        // sein Passwort oder seine Rolle geändert oder er beim IdP abgemeldet wurde.
        const current = token.sub ? await sessionUser(token.sub) : null;
        if (!current || !token.sub) return null;
        if (sessionRevoked(current.sessionsRevokedAt, token.loginAt) && !sessionRenewal.justReplaced(token.sub, token.loginAt)) return null;
        token.name = current.name;
        token.email = current.email;
        token.role = current.role;
        token.tenantId = current.tenantId;
        token.locale = current.locale;
        token.superAdmin = current.superAdmin;
        // eigene Passwortänderung: diese Sitzung bleibt, alle anderen enden (endOtherSessions)
        if (trigger === "update" && sessionRenewal.redeem((session as { renew?: string } | null)?.renew, token.sub, token.loginAt)) {
          token.loginAt = Date.now();
        }
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub!;
        session.user.role = token.role as UserRole;
        session.user.tenantId = token.tenantId as string;
        session.user.locale = token.locale as string;
        session.user.superAdmin = (token.superAdmin as boolean) ?? false;
      }
      return session;
    },
  },
});

export { handlers, auth, signIn, signOut };

/**
 * Alle Sitzungen eines Benutzers beenden: die Rückgabe gehört in das Update des Benutzers. Bei der eigenen Änderung
 * (keepCurrent) wird die laufende Sitzung vorher erneuert und bleibt bestehen.
 */
export async function endOtherSessions(keepCurrent: boolean): Promise<{ sessionsRevokedAt: Date }> {
  const sessionsRevokedAt = new Date();
  if (keepCurrent) await refreshSession({ renew: sessionRenewal.issue() } as Parameters<typeof refreshSession>[0]);
  return { sessionsRevokedAt };
}
