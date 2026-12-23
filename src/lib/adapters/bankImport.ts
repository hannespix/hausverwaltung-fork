import { XMLParser } from "fast-xml-parser";

// camt.053-Kontoauszug-Import (MT940 ist zum 11/2025 ausgelaufen).
// Sammelbuchungen (mehrere TxDtls je Ntry) werden in ihre Zahlungen zerlegt, vorgemerkte Umsätze übersprungen.

export interface BankEntry {
  date: string; // YYYY-MM-DD
  amount: number; // immer positiv
  direction: "EINGANG" | "AUSGANG";
  currency?: string;
  reference?: string;
  counterparty?: string; // Zahler (Eingang) bzw. Empfänger (Ausgang), #60
  counterpartyIban?: string;
  // Buchungsreferenz der Bank (AcctSvcrRef) für die Dublettenerkennung (#136).
  // ponytail: EndToEndId nicht, die vergibt der Zahler und sie kann sich wiederholen.
  bankRef?: string;
  /** Teil einer Sammelbuchung: Betrag, Richtung, Text und Referenz der ganzen Buchung */
  batch?: { amount: number; direction: string; reference?: string; bankRef?: string };
}

function toArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function num(amt: unknown): number {
  if (amt && typeof amt === "object" && "#text" in amt) return Number((amt as Record<string, unknown>)["#text"]);
  return Number(amt);
}

type Node = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- ungetypter XML-Baum

const dayOf = (d: Node | undefined): string | undefined => {
  const v = d?.Dt ?? d?.DtTm;
  return v ? String(v).slice(0, 10) : undefined;
};
const directionOf = (ind: unknown) => (ind === "DBIT" ? ("AUSGANG" as const) : ("EINGANG" as const));

/** Verwendungszweck und Gegenseite einer Zahlung */
function details(tx: Node | undefined, direction: BankEntry["direction"]): Pick<BankEntry, "reference" | "counterparty" | "counterpartyIban"> {
  const reference = toArray(tx?.RmtInf?.Ustrd).join(" ") || undefined;
  // Gegenseite: Dbtr bei Eingang, Cdtr bei Ausgang; Name ab camt.053.001.08 unter Pty
  const side = direction === "EINGANG" ? "Dbtr" : "Cdtr";
  const party = tx?.RltdPties?.[side];
  const name = party?.Nm ?? party?.Pty?.Nm;
  const iban = tx?.RltdPties?.[`${side}Acct`]?.Id?.IBAN;
  return {
    reference,
    ...(name ? { counterparty: String(name).trim() } : {}),
    ...(iban ? { counterpartyIban: String(iban).replace(/\s/g, "") } : {}),
  };
}

export function parseCamt053(xml: string): BankEntry[] {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  const obj = parser.parse(xml);
  const stmts = toArray(obj?.Document?.BkToCstmrStmt?.Stmt);
  const out: BankEntry[] = [];

  for (const stmt of stmts) {
    for (const ntry of toArray(stmt?.Ntry)) {
      // nur Gebuchtes: Vorgemerktes (PDNG) kommt später noch einmal als Buchung, INFO ist keine
      const status = ntry?.Sts?.Cd ?? ntry?.Sts;
      if (status === "PDNG" || status === "INFO") continue;
      const amount = Math.abs(num(ntry?.Amt));
      const currency = ntry?.Amt?.["@_Ccy"] ?? stmt?.Acct?.Ccy;
      const direction = directionOf(ntry?.CdtDbtInd);
      const date = dayOf(ntry?.BookgDt) ?? dayOf(ntry?.ValDt) ?? new Date(0).toISOString().slice(0, 10);
      const txs: Node[] = toArray(ntry?.NtryDtls).flatMap((d: Node) => toArray(d?.TxDtls));
      const count = Math.max(txs.length, ...toArray(ntry?.NtryDtls).map((d: Node) => Number(d?.Btch?.NbOfTxs) || 0));
      const base = { date, ...(currency ? { currency: String(currency) } : {}) };
      const ref = ntry?.AcctSvcrRef ?? (count > 1 ? undefined : txs[0]?.Refs?.AcctSvcrRef);
      const bankRef = ref ? { bankRef: String(ref).trim() } : {};

      if (count <= 1) {
        out.push({ ...base, amount, direction, ...details(txs[0], direction), ...bankRef });
        continue;
      }

      // Sammelbuchung: je Zahlung eine Buchung, wenn alle Einzelbeträge da sind und die Summe stimmt
      const parts = txs.map((tx, i) => {
        const amt = tx.Amt ?? tx.AmtDtls?.TxAmt?.Amt ?? tx.AmtDtls?.InstdAmt?.Amt;
        const dir = tx.CdtDbtInd ? directionOf(tx.CdtDbtInd) : direction;
        const own = tx.Refs?.AcctSvcrRef;
        return {
          entry: { ...base, amount: Math.abs(num(amt)), direction: dir, ...details(tx, dir) },
          sameCurrency: !amt?.["@_Ccy"] || !currency || amt["@_Ccy"] === currency,
          ref: ref ? `${String(ref).trim()}/${i + 1}` : own ? String(own).trim() : undefined,
        };
      });
      const sum = parts.reduce((s, p) => s + (p.entry.direction === direction ? p.entry.amount : -p.entry.amount), 0);
      if (parts.length === count && parts.every((p) => p.sameCurrency && p.entry.amount > 0) && Math.abs(sum - amount) < 0.005) {
        const unique = new Set(parts.map((p) => p.ref)).size === parts.length;
        const batch = { amount, direction, reference: parts[0].entry.reference, ...bankRef };
        for (const p of parts) out.push({ ...p.entry, ...(p.ref && unique ? { bankRef: p.ref } : {}), batch });
      } else {
        // Einzelbeträge fehlen: eine Buchung ohne Zahler, damit sie niemandem allein zugeordnet wird
        out.push({ ...base, amount, direction, reference: `Sammelbuchung mit ${count} Zahlungen`, ...bankRef });
      }
    }
  }
  return out;
}
