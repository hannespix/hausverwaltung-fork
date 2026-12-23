import { getTranslations } from "next-intl/server";
import { requireStaff, roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { PageHead } from "@/components/page-head";
import { PollCard, pollInclude } from "@/components/poll-card";
import { PollDialog } from "@/components/poll-form";
import { suggestSlots } from "@/lib/poll";

// Terminabstimmungen: offene zuerst, dann die letzten abgeschlossenen
export default async function PollsPage() {
  const user = await requireStaff();
  const t = await getTranslations();
  const canWrite = roleAllows(user.role, WRITE_ROLES);
  const polls = await prisma.appointmentPoll.findMany({ where: { tenantId: user.tenantId }, include: pollInclude, orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 60 });
  return (
    <div className="space-y-6">
      <PageHead title={t("poll.title")} subtitle={t("poll.subtitle")}>
        {canWrite && <PollDialog slots={suggestSlots(new Date())} people={[]} />}
      </PageHead>
      {polls.length === 0 && <p className="text-sm text-muted-foreground">{t("poll.empty")}</p>}
      <div className="grid gap-4 lg:grid-cols-2">{polls.map((p) => <PollCard key={p.id} poll={p} canWrite={canWrite} showTicket />)}</div>
    </div>
  );
}
