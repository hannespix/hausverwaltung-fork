// QR-Code (ISO/IEC 18004) für kurze Texte: Byte-Modus, Fehlerkorrektur L, Version 1–10 (bis 271 Zeichen).
// Eigene Umsetzung, damit das Geheimnis des zweiten Faktors nie an einen fremden Dienst oder ein Skript geht.

const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346]; // Codewörter je Version
const EC = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18]; // Korrekturwörter je Block (Stufe L)
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// Rechnen im Körper GF(256) mit dem Polynom 0x11d
const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function errorCorrection(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = [...gen, 0];
    gen.forEach((g, j) => { next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); });
  }
  return rest.slice(data.length);
}

/** BCH-Prüfbits an Format- bzw. Versionsangabe hängen. */
function withCheckBits(value: number, poly: number, bits: number): number {
  let r = value << bits;
  const top = 31 - Math.clz32(poly);
  while (r && 31 - Math.clz32(r) >= top) r ^= poly << (31 - Math.clz32(r) - top);
  return (value << bits) | r;
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Unruhe des Musters: lange gleichfarbige Reihen und 2×2-Flächen sind schlecht lesbar. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  for (let i = 0; i < n; i++) {
    for (const at of [(j: number) => m[i][j], (j: number) => m[j][i]]) {
      for (let j = 1, run = 1; j <= n; j++) {
        if (j < n && at(j) === at(j - 1)) run++;
        else { if (run >= 5) p += run - 2; run = 1; }
      }
    }
  }
  for (let r = 0; r < n - 1; r++)
    for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
  return p;
}

/** Matrix des QR-Codes, true = dunkel. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const v = TOTAL.findIndex((total, i) => bytes.length + (i >= 9 ? 3 : 2) <= total - EC[i] * BLOCKS[i]) + 1;
  if (!v) throw new Error("Text zu lang für den QR-Code");
  const [total, ec, blocks] = [TOTAL[v - 1], EC[v - 1], BLOCKS[v - 1]];
  const capacity = total - ec * blocks;

  // Datenstrom: Modus 0100, Länge, Bytes, Ende 0000, Füllbytes
  const bits: number[] = [];
  const put = (value: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(4, 4);
  put(bytes.length, v >= 10 ? 16 : 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // Blöcke bilden (die letzten sind ggf. ein Wort länger) und verschränken
  const short = Math.floor(capacity / blocks);
  const longFrom = blocks - (capacity % blocks);
  const parts: number[][] = [];
  for (let b = 0, at = 0; b < blocks; b++) { const len = short + (b >= longFrom ? 1 : 0); parts.push(data.slice(at, at + len)); at += len; }
  const checks = parts.map((p) => errorCorrection(p, ec));
  const words: number[] = [];
  for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.length) words.push(p[i]);
  for (let i = 0; i < ec; i++) for (const c of checks) words.push(c[i]);

  // Feste Muster
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const set = (r: number, c: number, on: boolean) => { if (r >= 0 && c >= 0 && r < n && c < n) { m[r][c] = on; fixed[r][c] = true; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [R, C] of [[3, 3], [3, n - 4], [n - 4, 3]])
    for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) { const d = Math.max(Math.abs(r), Math.abs(c)); set(R + r, C + c, d !== 2 && d !== 4); }
  const a = ALIGN[v - 1];
  for (const R of a) for (const C of a) {
    if ((R === 6 && C === 6) || (R === 6 && C === n - 7) || (R === n - 7 && C === 6)) continue;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(R + r, C + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  const format = (mask: number) => {
    const f = withCheckBits((1 << 3) | mask, 0x537, 10) ^ 0x5412;
    const bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      set(i < 6 ? i : i < 8 ? i + 1 : n - 15 + i, 8, bit(i));
      set(8, i < 8 ? n - 1 - i : i === 8 ? 7 : 14 - i, bit(i));
    }
    set(n - 8, 8, true);
  };
  format(0); // Plätze belegen
  if (v >= 7) {
    const info = withCheckBits(v, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const on = ((info >> i) & 1) === 1;
      set(Math.floor(i / 3), n - 11 + (i % 3), on);
      set(n - 11 + (i % 3), Math.floor(i / 3), on);
    }
  }

  // Daten im Zickzack von rechts unten, Spalte 6 (Takt) auslassen
  const stream = words.flatMap((w) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => ((w >> i) & 1) === 1));
  let k = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const c of [right, right - 1]) if (!fixed[r][c]) m[r][c] = stream[k++] ?? false;
    }
  }

  // Maske mit dem ruhigsten Bild
  const apply = (mask: number) => {
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fixed[r][c] && MASKS[mask](r, c)) m[r][c] = !m[r][c];
  };
  let best = 0, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    apply(mask); format(mask);
    const p = penalty(m);
    if (p < bestScore) { best = mask; bestScore = p; }
    apply(mask);
  }
  apply(best); format(best);
  return m;
}

/** SVG-Pfad der dunklen Felder; Kantenlänge = size (mit 4 Feldern Rand). */
export function qrPath(text: string): { size: number; d: string } {
  const m = qrMatrix(text);
  return {
    size: m.length + 8,
    d: m.flatMap((row, r) => row.flatMap((on, c) => (on ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join(""),
  };
}
