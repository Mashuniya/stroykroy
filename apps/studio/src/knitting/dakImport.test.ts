/**
 * Проверка чтения схем .pat / .stp без реальных файлов машины:
 * собираем файл по спецификации формата и читаем его тем же парсером.
 * Запуск: node apps/studio/src/knitting/dakImport.test.ts
 */
import assert from "node:assert/strict";
import { parseDak, parsePat, parseStp, toBitPattern, isPat, isStp, stpXorKey } from "./dakImport.ts";

const rows = [
  [0, 0, 1, 1, 1, 1, 0, 0],
  [0, 1, 1, 0, 0, 1, 1, 0],
  [0, 1, 1, 0, 0, 1, 1, 0],
  [0, 0, 1, 1, 1, 1, 0, 0],
];

function buildPat(width: number, height: number, grid: number[][]): Uint8Array {
  const d = new Uint8Array(0x165 + height * 8 + 4 + 0x47 * 0x19);
  d[0] = 0x44; d[1] = 0x34; d[2] = 0x43; // D4C
  d[0x13a] = width & 0xff; d[0x13b] = (width >> 8) & 0xff;
  d[0x13c] = height & 0xff; d[0x13d] = (height >> 8) & 0xff;
  let pos = 0x165;
  for (const row of grid) {
    let i = 0;
    while (i < row.length) {
      let run = 1;
      while (i + run < row.length && row[i + run] === row[i] && run < 0x7f) run++;
      if (run === 1) d[pos++] = row[i];
      else { d[pos++] = 0x80 | run; d[pos++] = row[i]; }
      i += run;
    }
  }
  d[pos + 1] = 0xfe;
  const colors = pos + 2;
  for (let c = 0; c < 2; c++) {
    const p = colors + c * 0x19;
    d[p] = 0x10;
    d[p + 6] = c === 0 ? 255 : 0;
    d[p + 7] = c === 0 ? 255 : 0;
    d[p + 8] = c === 0 ? 255 : 0;
  }
  return d;
}

function buildStp(width: number, height: number, grid: number[][]): Uint8Array {
  const d = new Uint8Array(0xf8 + 0x400 + 0x47 * 0x19 + 64);
  d[0] = 0x44; d[1] = 0x37; d[2] = 0x63; // D7c
  d[3] = width & 0xff; d[4] = (width >> 8) & 0xff;
  d[5] = height & 0xff; d[6] = (height >> 8) & 0xff;
  d[0x20] = 7;
  d[0x35] = 0x34; d[0x36] = 0x12; d[0x37] = 0x56; d[0x38] = 0x78;
  d[0x39] = 0x21; d[0x3a] = 0x43;
  d[0x3d] = 0x11; d[0x3e] = 0x22;
  d[0x3f] = 0x05;
  const putStr = (at: number, s: string) => { d[at] = s.length; for (let i = 0; i < s.length; i++) d[at + 1 + i] = s.charCodeAt(i); };
  putStr(0x41, "Silver");
  putStr(0x60, "Reed");

  const key = stpXorKey(d, 21000);
  const rle: number[] = [];
  for (const row of grid) {
    let i = 0;
    while (i < row.length) {
      let run = 1;
      while (i + run < row.length && row[i + run] === row[i] && run < 0x7f) run++;
      if (run === 1) rle.push(row[i]);
      else { rle.push(0x80 | run, row[i]); }
      i += run;
    }
  }

  let pos = 0xf8;
  const putBlock = (h: number, data: number[]) => {
    d[pos] = h & 0xff; d[pos + 1] = (h >> 8) & 0xff;
    d[pos + 2] = data.length & 0xff; d[pos + 3] = (data.length >> 8) & 0xff;
    for (let i = 0; i < data.length; i++) d[pos + 4 + i] = data[i] ^ key[i];
    pos += 4 + data.length;
  };
  putBlock(height, rle);
  putBlock(height, [1, 2, 3]);

  for (let c = 0; c < 2; c++) {
    const p = pos + c * 0x19;
    d[p] = 0x10;
    d[p + 6] = c === 0 ? 255 : 0;
    d[p + 7] = c === 0 ? 255 : 0;
    d[p + 8] = c === 0 ? 255 : 0;
  }
  return d;
}

function asText(p: { width: number; height: number; indices: Uint8Array }): string {
  const out: string[] = [];
  for (let r = 0; r < p.height; r++) {
    let line = "";
    for (let c = 0; c < p.width; c++) line += p.indices[r * p.width + c] === 0 ? "." : "#";
    out.push(line);
  }
  return out.join("\n");
}

const expected = rows.map((r) => r.map((v) => (v ? "#" : ".")).join("")).join("\n");

const patFile = buildPat(8, 4, rows);
assert.equal(isPat(patFile), true, ".pat не распознан по заголовку");
const pat = parsePat(patFile);
assert.equal(pat.width, 8);
assert.equal(pat.height, 4);
assert.equal(asText(pat), expected, "схема .pat прочитана неверно");
assert.deepEqual(toBitPattern(pat).bits.reduce((a, b) => a + b, 0), 16);
console.log(".pat: ok");

const stpFile = buildStp(8, 4, rows);
assert.equal(isStp(stpFile), true, ".stp не распознан по заголовку");
const stp = parseStp(stpFile);
assert.equal(stp.width, 8);
assert.equal(stp.height, 4);
assert.equal(asText(stp), expected, "схема .stp прочитана неверно");
console.log(".stp: ok");

assert.equal(parseDak(patFile).format, "pat");
assert.equal(parseDak(stpFile).format, "stp");
assert.throws(() => parseDak(new Uint8Array(400)), /Неизвестный формат/);
console.log("выбор формата и отказ на мусоре: ok");
