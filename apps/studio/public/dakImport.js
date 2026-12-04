// Сгенерировано из apps/studio/src/knitting/dakImport.ts — правьте исходник, не этот файл.
// Пересборка: npm run build:dak --workspace=apps/studio
const word = (d, i) => (d[i] & 0xff) | ((d[i + 1] & 0xff) << 8);
const dword = (d, i) => word(d, i) + (word(d, i + 2) << 16);
const ascii = (d, n) => String.fromCharCode(...d.subarray(0, n));
function fail(msg) {
    throw new Error(msg);
}
function pascalString(d, i) {
    const n = d[i] & 0xff;
    return String.fromCharCode(...d.subarray(i + 1, i + 1 + n));
}
function decodeRuns(width, height, byteAt, start) {
    const out = new Uint8Array(width * height);
    let pos = start;
    for (let row = 0; row < height; row++) {
        let col = 0;
        while (col < width) {
            let run = 1;
            let color = byteAt(pos++);
            if (color & 0x80) {
                run = color & 0x7f;
                color = byteAt(pos++);
            }
            for (let k = 0; k < run && col < width; k++)
                out[row * width + col++] = color;
        }
    }
    return { indices: out, pos };
}
function readColorBlock(d, start) {
    const palette = [];
    for (let i = 0; i < 0x47; i++) {
        const p = start + i * 0x19;
        if (p + 0x1a > d.length)
            break;
        if (d[p] & 0x10)
            palette[i] = { r: d[p + 6] & 0xff, g: d[p + 7] & 0xff, b: d[p + 8] & 0xff };
    }
    return palette;
}
function ensurePalette(palette, indices) {
    for (let i = 0; i < palette.length; i++)
        if (!palette[i])
            palette[i] = { r: 0, g: 0, b: 0 };
    for (const v of indices)
        if (!palette[v])
            palette[v] = { r: 0, g: 0, b: 0 };
    return palette;
}
export function isPat(d) {
    if (d.length < 0x165)
        return false;
    const h = ascii(d, 3);
    return h === "D4C" || h === "D6C";
}
export function isStp(d) {
    return d.length > 0x100 && ascii(d, 3) === "D7c";
}
export function parsePat(d) {
    if (!isPat(d))
        fail("Это не файл .pat: ожидался заголовок D4C или D6C.");
    const width = word(d, 0x13a);
    const height = word(d, 0x13c);
    if (!width || !height)
        fail("В заголовке .pat не указаны размеры схемы.");
    if (width > 500 || height > 800)
        fail("Схема слишком большая: " + width + " x " + height + ".");
    const decoded = decodeRuns(width, height, (p) => d[p] & 0xff, 0x165);
    let pos = decoded.pos + 1;
    while (pos < d.length) {
        pos += 1;
        if ((d[pos - 1] & 0xff) === 0xfe)
            break;
        pos += (d[pos] & 0xff) + 1;
        pos += (d[pos] & 0xff) + 3;
    }
    let palette = pos < d.length ? readColorBlock(d, pos) : [];
    if (palette.filter(Boolean).length === 0)
        palette = headerPalette(d);
    return { format: "pat", width, height, indices: decoded.indices, palette: ensurePalette(palette, decoded.indices) };
}
function headerPalette(d) {
    const palette = [];
    for (let i = 0; i < 0x80; i++) {
        const a = d[i + 3] & 0xff;
        if (a === 0xff)
            continue;
        const p = 3 * (a & 0x0f);
        palette[i] = { r: d[0x107 + p] & 0xff, g: d[0x106 + p] & 0xff, b: d[0x105 + p] & 0xff };
    }
    return palette;
}
export function stpXorKey(d, maxLen) {
    let key1 = dword(d, 0x35) >> 1;
    key1 += word(d, 0x3f) << 2;
    key1 += dword(d, 0x39);
    key1 += word(d, 0x3d);
    key1 += d[0x20] & 0xff;
    const salt1 = word(d, 0x39);
    const salt2 = (dword(d, 0x35) & 0xffff) > 0 ? 1 : 0;
    const append = (base, add, max) => (base + add).slice(0, max);
    let ks = pascalString(d, 0x60);
    ks = append(ks, pascalString(d, 0x41), 0x6e);
    ks = append(ks, String(word(d, 0x3d)), 0x7d);
    ks = append(ks, String(d[0x20] & 0xff), 0x8c);
    ks = append(ks, pascalString(d, 0x41), 0xaa);
    ks = append(ks, String(d[0x20] & 0xff), 0xb9);
    ks = append(ks, String(word(d, 0x3d)), 0xc8);
    let key2 = key1;
    for (let i = 0; i < ks.length; i++) {
        const b = Math.floor(ks.charCodeAt(i) / 2);
        const sw = (i + 1) % 3;
        if (sw === 0)
            key2 += (i + 1) * b + Math.floor((salt2 + b) / 7);
        else if (sw === 1)
            key2 += (i + 1) * salt2 + b * 6 + Math.floor((b / 5) * word(d, 0x3f));
        else
            key2 += (i + 1) * salt1 + b * 4;
    }
    let ks2 = String(key2 * 3);
    ks2 = append(ks2, String(key2), 0x1e);
    ks2 = append(ks2, String(key2 * 4), 0x2d);
    ks2 = append(ks2, String(key2 * 2), 0x3c);
    ks2 = append(ks2, String(key2 * 5), 0x4b);
    ks2 = append(ks2, String(key2 * 6), 0x5a);
    ks2 = append(ks2, String(key2 * 8), 0x69);
    ks2 = append(ks2, String(key2 * 7), 0x78);
    const key = new Uint8Array(maxLen);
    for (let i = 0; i < maxLen; i++) {
        const idx = (i + 1) % ks2.length;
        const t1 = ks2.charCodeAt(idx) & 0xff;
        const t2 = (key2 % (i + 1)) & 0xff;
        key[i] = t1 ^ t2;
    }
    return key;
}
export function parseStp(d) {
    if (!isStp(d))
        fail("Это не файл .stp: ожидался заголовок D7c.");
    const width = word(d, 3);
    const height = word(d, 5);
    if (!width || !height)
        fail("В заголовке .stp не указаны размеры схемы.");
    if (width > 500 || height > 3000)
        fail("Схема слишком большая: " + width + " x " + height + ".");
    const xor = stpXorKey(d, 21000);
    const readBlocks = (start) => {
        const blocks = [];
        let pos = start;
        for (;;) {
            const h = word(d, pos);
            const size = word(d, pos + 2);
            if (pos + 4 + size > d.length)
                fail("Файл .stp обрывается: блок данных выходит за конец файла.");
            const data = new Uint8Array(size);
            for (let i = 0; i < size; i++)
                data[i] = d[pos + 4 + i] ^ xor[i];
            blocks.push({ height: h, data });
            pos += size + 4;
            if (h === height)
                return { blocks, pos };
        }
    };
    const color = readBlocks(0xf8);
    const stitch = readBlocks(color.pos);
    const indices = new Uint8Array(width * height);
    let acc = 0;
    for (const b of color.blocks) {
        let pos = 0;
        for (let r = 0; r < b.height; r++) {
            let col = 0;
            while (col < width) {
                let run = 1;
                let sym = b.data[pos++];
                if (sym & 0x80) {
                    run = sym & 0x7f;
                    sym = b.data[pos++];
                }
                const row = acc + r;
                if (row < height)
                    for (let k = 0; k < run && col < width; k++)
                        indices[row * width + col++] = sym;
                else
                    col += run;
            }
        }
        acc += b.height;
    }
    const palette = ensurePalette(readColorBlock(d, stitch.pos), indices);
    return { format: "stp", width, height, indices, palette };
}
export function parseDak(d) {
    if (isPat(d))
        return parsePat(d);
    if (isStp(d))
        return parseStp(d);
    return fail("Неизвестный формат: поддерживаются .pat (D4C/D6C) и .stp (D7c).");
}
export function toBitPattern(p, invert = false) {
    const counts = new Map();
    for (const v of p.indices)
        counts.set(v, (counts.get(v) ?? 0) + 1);
    let bg = 0, best = -1;
    for (const [k, v] of counts)
        if (v > best) {
            best = v;
            bg = k;
        }
    const bits = new Uint8Array(p.width * p.height);
    for (let i = 0; i < bits.length; i++) {
        const knit = p.indices[i] !== bg;
        bits[i] = knit !== invert ? 1 : 0;
    }
    return { width: p.width, height: p.height, bits };
}
