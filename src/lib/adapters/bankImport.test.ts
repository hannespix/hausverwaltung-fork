import { describe, it, expect } from "vitest";
import { parseCamt053 } from "./bankImport";

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Ntry>
        <Amt Ccy="EUR">780.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <BookgDt><Dt>2026-07-03</Dt></BookgDt>
        <NtryDtls><TxDtls><RmtInf><Ustrd>Miete Juli EG links</Ustrd></RmtInf></TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">120.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <ValDt><Dt>2026-07-05</Dt></ValDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

describe("parseCamt053", () => {
  it("liest Buchungen mit Betrag, Richtung, Datum, Zweck", () => {
    const e = parseCamt053(SAMPLE);
    expect(e).toHaveLength(2);
    expect(e[0]).toEqual({
      date: "2026-07-03",
      amount: 780,
      currency: "EUR",
      direction: "EINGANG",
      reference: "Miete Juli EG links",
    });
    expect(e[1].direction).toBe("AUSGANG");
    expect(e[1].amount).toBe(120.5);
    expect(e[1].reference).toBeUndefined();
  });

  it("liest die Gegenseite (#60), auch im Format .001.08", () => {
    const xml = `<Document><BkToCstmrStmt><Stmt>
      <Ntry><Amt>10</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-07-01</Dt></BookgDt>
        <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Max Mieter</Nm></Dbtr><DbtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></DbtrAcct>
          <Cdtr><Nm>Wir</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
      <Ntry><Amt>5</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-07-02</Dt></BookgDt>
        <NtryDtls><TxDtls><RltdPties><Cdtr><Pty><Nm>Stadtwerke</Nm></Pty></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
    const [a, b] = parseCamt053(xml);
    expect([a.counterparty, a.counterpartyIban]).toEqual(["Max Mieter", "DE02120300000000202051"]);
    expect([b.counterparty, b.counterpartyIban]).toEqual(["Stadtwerke", undefined]);
  });

  const entry = (x: string) => parseCamt053(`<Document><BkToCstmrStmt><Stmt><Acct><Ccy>EUR</Ccy></Acct><Ntry>${x}</Ntry></Stmt></BkToCstmrStmt></Document>`);
  const day = "<BookgDt><Dt>2026-05-01</Dt></BookgDt>";
  const tx = (name: string, amount: string, more = "") => `<TxDtls>${more}${amount}<RltdPties><Dbtr><Nm>${name}</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Miete ${name}</Ustrd></RmtInf></TxDtls>`;

  it("Buchungsdatum mit Uhrzeit (DtTm)", () => {
    expect(entry(`<Amt Ccy="EUR">10</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><DtTm>2026-05-01T23:30:00+02:00</DtTm></BookgDt>`)[0].date).toBe("2026-05-01");
    expect(entry(`<Amt Ccy="EUR">10</Amt><CdtDbtInd>CRDT</CdtDbtInd><ValDt><DtTm>2026-05-02T00:00:00</DtTm></ValDt>`)[0].date).toBe("2026-05-02");
  });

  it("Vorgemerktes (PDNG) wird übersprungen, Gebuchtes nicht", () => {
    const e = (sts: string) => entry(`<Amt Ccy="EUR">10</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>${sts}</Sts>${day}`);
    expect(e("PDNG")).toEqual([]);
    expect(e("<Cd>PDNG</Cd>")).toEqual([]);
    expect(e("BOOK")).toHaveLength(1);
    expect(e("<Cd>BOOK</Cd>")).toHaveLength(1);
  });

  it("Sammelbuchung: je Zahlung eine Buchung mit eigenem Zahler und eigener Referenz", () => {
    const head = `<Amt Ccy="EUR">1300</Amt><CdtDbtInd>CRDT</CdtDbtInd>${day}<AcctSvcrRef>R1</AcctSvcrRef>`;
    for (const a of [(n: number) => `<Amt Ccy="EUR">${n}</Amt>`, (n: number) => `<AmtDtls><TxAmt><Amt Ccy="EUR">${n}</Amt></TxAmt></AmtDtls>`]) {
      const parts = entry(`${head}<NtryDtls>${tx("Müller", a(650.5))}${tx("Schmidt", a(649.5))}</NtryDtls>`);
      expect(parts.map((p) => [p.counterparty, p.amount, p.reference, p.bankRef])).toEqual([["Müller", 650.5, "Miete Müller", "R1/1"], ["Schmidt", 649.5, "Miete Schmidt", "R1/2"]]);
      expect(parts[0].batch).toEqual({ amount: 1300, direction: "EINGANG", reference: "Miete Müller", bankRef: "R1" });
    }
  });

  it("Sammelbuchung ohne passende Einzelbeträge: eine Buchung ohne Zahler", () => {
    const head = `<Amt Ccy="EUR">1300</Amt><CdtDbtInd>CRDT</CdtDbtInd>${day}`;
    const whole = [{ date: "2026-05-01", currency: "EUR", amount: 1300, direction: "EINGANG", reference: "Sammelbuchung mit 2 Zahlungen" }];
    expect(entry(`${head}<NtryDtls>${tx("Müller", "")}${tx("Schmidt", "")}</NtryDtls>`)).toEqual(whole);
    expect(entry(`${head}<NtryDtls>${tx("Müller", "<Amt Ccy=\"EUR\">650</Amt>")}${tx("Schmidt", "<Amt Ccy=\"EUR\">600</Amt>")}</NtryDtls>`)).toEqual(whole);
    expect(entry(`${head}<NtryDtls><Btch><NbOfTxs>2</NbOfTxs></Btch>${tx("Müller", "")}</NtryDtls>`)).toEqual(whole);
  });

  it("verkraftet leeres Dokument", () => {
    expect(parseCamt053("<Document></Document>")).toEqual([]);
  });
});
