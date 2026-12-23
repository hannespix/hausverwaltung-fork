import { authenticateBearer, unauthorized } from "@/lib/api-auth";
import { ApiWriteError } from "@/lib/api-write";
import { INSIGHTS } from "@/server/api-insights";

async function run(req: Request, name: string, args: Record<string, unknown>) {
  const p = await authenticateBearer(req);
  if (!p) return unauthorized();
  const insight = Object.hasOwn(INSIGHTS, name) ? INSIGHTS[name] : null;
  if (!insight) return Response.json({ error: "Auswertung nicht gefunden" }, { status: 404 });
  try {
    return Response.json(await insight.run(p.tenantId, args));
  } catch (e) {
    if (e instanceof ApiWriteError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  return run(req, (await params).name, Object.fromEntries(new URL(req.url).searchParams));
}
/** Für lange Texte (read_contract, analyse_note); speichert nichts. */
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const body = await req.json().catch(() => null);
  return run(req, (await params).name, body && typeof body === "object" ? body : {});
}
