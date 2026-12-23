import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";

// Einfacher Bericht als PDF aus Bausteinen (Eigentümerbericht, Exposé, Objektkontrolle).

const FONTS = path.join(process.cwd(), "src/assets/fonts");
const mm = (v: number) => v * 2.834645669;

export type ReportBlock =
  | { type: "heading"; text: string }
  | { type: "text"; text: string }
  | { type: "bullets"; items: string[] }
  | { type: "pairs"; rows: [string, string][] }
  | { type: "figures"; items: { label: string; value: string }[] }
  | { type: "table"; head: string[]; rows: string[][]; widths: number[]; right?: number[] } // Breiten in mm, Summe 170
  | { type: "image"; data: Buffer; height: number };

export function reportPdf(p: { title: string; subtitle: string; author: string; blocks: ReportBlock[]; page: (n: number, of: number) => string }): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4", margins: { top: mm(18), bottom: mm(20), left: mm(20), right: mm(20) }, font: path.join(FONTS, "LiberationSans-Regular.ttf"),
    info: { Title: p.title, Author: p.author, Creator: "HaVeWa" }, bufferPages: true,
  });
  doc.registerFont("R", path.join(FONTS, "LiberationSans-Regular.ttf"));
  doc.registerFont("B", path.join(FONTS, "LiberationSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => { doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const W = mm(170), X = mm(20);
  const room = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

  doc.font("R").fontSize(9).fillColor("#666").text(p.author, X, mm(16), { width: W });
  doc.font("B").fontSize(17).fillColor("black").text(p.title, X, doc.y + 4, { width: W });
  if (p.subtitle) doc.font("R").fontSize(10.5).fillColor("#444").text(p.subtitle, X, doc.y + 2, { width: W }).fillColor("black");
  doc.moveDown(0.8);

  for (const b of p.blocks) {
    doc.font("R").fontSize(9.5);
    if (b.type === "heading") {
      room(mm(22));
      doc.moveDown(0.7).font("B").fontSize(11.5).text(b.text, X, doc.y, { width: W }).moveDown(0.35);
    } else if (b.type === "text") doc.text(b.text, X, doc.y, { width: W, lineGap: 1.5 }).moveDown(0.4);
    else if (b.type === "bullets") {
      for (const s of b.items) {
        room(doc.heightOfString(s, { width: W - 10 }));
        const y = doc.y;
        doc.text("–", X, y, { width: 10 }).text(s, X + 10, y, { width: W - 10 }).moveDown(0.1);
      }
    } else if (b.type === "pairs") {
      for (const [k, v] of b.rows) {
        room(Math.max(doc.heightOfString(k, { width: mm(58) }), doc.heightOfString(v || "–", { width: W - mm(60) })));
        const y = doc.y;
        doc.fillColor("#555").text(k, X, y, { width: mm(58) });
        const yk = doc.y;
        doc.fillColor("black").text(v || "–", X + mm(60), y, { width: W - mm(60) });
        doc.y = Math.max(doc.y, yk) + 2;
      }
    } else if (b.type === "figures") {
      room(mm(18));
      const y = doc.y, w = W / b.items.length;
      b.items.forEach((f, i) => {
        doc.rect(X + i * w + (i ? 3 : 0), y, w - (i ? 3 : 0), mm(15)).fill("#f3f4f6").fillColor("#555").font("R").fontSize(8).text(f.label, X + i * w + 9, y + 7, { width: w - 14, height: 10, ellipsis: true });
        doc.fillColor("black").font("B").fontSize(12.5).text(f.value, X + i * w + 9, y + 20, { width: w - 14, height: 16, ellipsis: true });
      });
      doc.y = y + mm(18);
    } else if (b.type === "image") {
      room(mm(b.height));
      const y = doc.y;
      try { doc.image(b.data, X, y, { fit: [W, mm(b.height)] }); doc.y = y + mm(b.height + 3); } catch { /* Format, das pdfkit nicht kennt: ohne Bild weiter */ }
    } else {
      const draw = (cells: string[], bold: boolean) => {
        doc.font(bold ? "B" : "R").fontSize(8.8);
        const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || " ", { width: mm(b.widths[i]) - 6 }))) + 6;
        room(h);
        const y = doc.y;
        let x = X;
        cells.forEach((c, i) => { doc.text(c || " ", x + 3, y + 3, { width: mm(b.widths[i]) - 6, align: b.right?.includes(i) ? "right" : "left" }); x += mm(b.widths[i]); });
        doc.moveTo(X, y + h).lineTo(X + W, y + h).lineWidth(bold ? 0.8 : 0.3).strokeColor(bold ? "#444" : "#bbb").stroke().strokeColor("black");
        doc.y = y + h;
      };
      draw(b.head, true);
      for (const r of b.rows) draw(r, false);
      doc.moveDown(0.4);
    }
    doc.x = X;
  }
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.font("R").fontSize(8).fillColor("#666").text(`${p.title} · ${p.page(i + 1, count)}`, X, mm(285), { width: W, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}
