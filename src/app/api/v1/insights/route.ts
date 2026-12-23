import { authenticateBearer, unauthorized } from "@/lib/api-auth";
import { INSIGHTS } from "@/server/api-insights";

export async function GET(req: Request) {
  if (!(await authenticateBearer(req))) return unauthorized();
  return Response.json(Object.entries(INSIGHTS).map(([name, i]) => ({ name, description: i.description, params: i.params, required: i.required ?? [] })));
}
