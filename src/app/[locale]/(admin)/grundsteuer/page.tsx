import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { requireStaff } from "@/lib/rbac";

// Grundsteuer liegt jetzt unter Steuer (#152); alte Lesezeichen weiterleiten.
export default async function GrundsteuerRedirect() {
  await requireStaff();
  redirect({ href: "/tax/grundsteuer", locale: await getLocale() });
}
