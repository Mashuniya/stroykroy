/** Служебные функции для строго 1-битного чёрно-белого PNG, который читает AYAB. */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(typeBytes.length + data.length);
  crcInput.set(typeBytes);
  crcInput.set(data, typeBytes.length);
  view.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const Ctor = (
    globalThis as unknown as {
      CompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array>;
    }
  ).CompressionStream;
  if (!Ctor) throw new Error("Браузер не поддерживает сжатие PNG (CompressionStream).");
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new Ctor("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** PNG 1 бит/пиксель, ч/б — формат, который AYAB читает без пересчёта. */
export async function encodeMonoPng(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): Promise<Blob> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("Неверный размер рисунка.");
  }
  if (rgba.length < width * height * 4) throw new Error("Недостаточно пикселей для рисунка.");

  const rowBytes = Math.ceil(width / 8);
  const raw = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const row = y * (rowBytes + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const alpha = rgba[i + 3];
      const light =
        alpha < 128 ? 255 : 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (light >= 128) raw[row + 1 + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }

  const pixels = await deflate(raw);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return new Blob(
    [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) as unknown as BlobPart,
      pngChunk("IHDR", ihdr) as unknown as BlobPart,
      pngChunk("IDAT", pixels) as unknown as BlobPart,
      pngChunk("IEND", new Uint8Array(0)) as unknown as BlobPart,
    ],
    { type: "image/png" },
  );
}

/** Готовая матрица: 1 — тёмная клетка (выбор иглы), 0 — светлая. */
export async function encodeMonoPngFromBits(
  width: number,
  height: number,
  bits: Uint8Array,
): Promise<Blob> {
  if (bits.length !== width * height) throw new Error("Размер матрицы не совпадает с рисунком.");
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < bits.length; i++) {
    const value = bits[i] ? 0 : 255;
    const j = i * 4;
    rgba[j] = value;
    rgba[j + 1] = value;
    rgba[j + 2] = value;
    rgba[j + 3] = 255;
  }
  return encodeMonoPng(width, height, rgba);
}

/** Вариант для сохранения в общую библиотеку рисунков (data URL). */
export async function encodeMonoPngDataUrl(
  width: number,
  height: number,
  bits: Uint8Array,
): Promise<string> {
  const blob = await encodeMonoPngFromBits(width, height, bits);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}
