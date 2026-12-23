"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { setReportCycle } from "@/server/actions/owner-reports";

export function ReportCycle({ propertyId, cycle, name }: { propertyId: string; cycle: string; name: string }) {
  const t = useTranslations();
  const [pending, start] = useTransition();
  return (
    <select
      defaultValue={cycle} disabled={pending} aria-label={`${t("ownerReport.cycleLabel")}: ${name}`} className="h-9 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30"
      onChange={(e) => {
        const fd = new FormData();
        fd.set("propertyId", propertyId);
        fd.set("cycle", e.target.value);
        start(async () => { await setReportCycle(fd); toast.success(t("common.saved")); });
      }}
    >
      {["NONE", "QUARTERLY", "YEARLY"].map((c) => <option key={c} value={c}>{t(`ownerReport.cycle.${c}` as never)}</option>)}
    </select>
  );
}
