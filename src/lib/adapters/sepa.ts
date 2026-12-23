// SEPA-Lastschrift-Export (pain.008.001.08, Basislastschrift CORE) für den Miet-Einzug.
// Die deutschen Banken nehmen seit November 2026 nur noch die Fassung .08 an.
// Sequenz immer RCUR: FRST ist seit November 2016 auch für den ersten Einzug nicht mehr nötig.

export interface SepaEntry {
  mandateRef: string;
  /** Datum der Unterschrift, YYYY-MM-DD */
  signedDate: string;
  iban: string;
  debtorName: string;
  amount: number;
  /** eindeutig je Einzug, kommt bei Rücklastschriften zurück */
  endToEndId: string;
  reference: string;
}

/** Zeichenvorrat der Banken: Umlaute umschreiben, Übriges durch Leerzeichen ersetzen; auf die Höchstlänge gekürzt. */
export function sepaText(s: string, max: number): string {
  return s
    .replace(/[äöüÄÖÜß]/g, (c) => ({ ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss" })[c]!)
    .normalize("NFD").replace(/\p{M}/gu, "").replace(/[·–—]/g, "-")
    .replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

export function toPain008(
  entries: SepaEntry[],
  opts: {
    creditorName: string; creditorIban: string; creditorId: string; msgId: string; createdAt: string;
    /** Einzugstag, YYYY-MM-DD */
    collectionDate: string;
  },
): string {
  const text = (s: string, max: number) => sepaText(s, max).replace(/'/g, "&apos;");
  // in Cent summieren, damit die Kontrollsumme stimmt
  const sum = (entries.reduce((a, e) => a + Math.round(e.amount * 100), 0) / 100).toFixed(2);
  const agent = "<FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId>"; // BIC ist bei IBAN-Only entbehrlich
  const txs = entries
    .map(
      (e) => `      <DrctDbtTxInf>
        <PmtId><EndToEndId>${text(e.endToEndId, 35) || "NOTPROVIDED"}</EndToEndId></PmtId>
        <InstdAmt Ccy="EUR">${e.amount.toFixed(2)}</InstdAmt>
        <DrctDbtTx><MndtRltdInf><MndtId>${text(e.mandateRef, 35)}</MndtId><DtOfSgntr>${e.signedDate}</DtOfSgntr></MndtRltdInf></DrctDbtTx>
        <DbtrAgt>${agent}</DbtrAgt>
        <Dbtr><Nm>${text(e.debtorName, 70)}</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>${e.iban}</IBAN></Id></DbtrAcct>
        <RmtInf><Ustrd>${text(e.reference, 140)}</Ustrd></RmtInf>
      </DrctDbtTxInf>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>${text(opts.msgId, 35)}</MsgId>
      <CreDtTm>${opts.createdAt}</CreDtTm>
      <NbOfTxs>${entries.length}</NbOfTxs>
      <CtrlSum>${sum}</CtrlSum>
      <InitgPty><Nm>${text(opts.creditorName, 70)}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${text(opts.msgId, 35)}</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <NbOfTxs>${entries.length}</NbOfTxs>
      <CtrlSum>${sum}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf>
      <ReqdColltnDt>${opts.collectionDate}</ReqdColltnDt>
      <Cdtr><Nm>${text(opts.creditorName, 70)}</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>${opts.creditorIban}</IBAN></Id></CdtrAcct>
      <CdtrAgt>${agent}</CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>${opts.creditorId}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>
${txs}
    </PmtInf>
  </CstmrDrctDbtInitn>
</Document>`;
}
