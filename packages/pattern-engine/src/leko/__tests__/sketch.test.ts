import { dropContourSpikes, fullPanelOutline, garmentFlatSvg, garmentSketchSvg, pickPanelPiece, roundNeckline, type SketchPiece } from "../sketch.js";

let failed = false;
const ok = (c: boolean, m: string) => { console.log(c ? "ok:" : "FAIL:", m); if (!c) failed = true; };
const near = (a: number, b: number, e = 0.01) => Math.abs(a - b) < e;
const bbox = (v: { x: number; y: number }[]) => {
  const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
type P = { x: number; y: number };

// --- вытачка-«щель» на контуре убирается
const withDart: P[] = [
  { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 11, y: 0 },
  { x: 20, y: 0 }, { x: 20, y: 30 }, { x: 0, y: 30 },
];
const clean = dropContourSpikes(withDart);
ok(clean.length < withDart.length, `вытачка-щель убрана (${withDart.length} → ${clean.length} точек)`);

// --- целая симметричная деталь не разворачивается
const full: P[] = [
  { x: -20, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 5 }, { x: 25, y: 15 }, { x: 20, y: 55 },
  { x: 0, y: 60 }, { x: -20, y: 55 }, { x: -25, y: 15 }, { x: -20, y: 5 },
];
ok(near(bbox(fullPanelOutline(full)).w, bbox(full).w), "целая симметричная панель остаётся как есть");

// --- половина (сгиб по левому краю, пройма справа) достраивается до целого
const half: P[] = [
  { x: 0, y: 0 }, { x: 8, y: 0 },      // горловина у сгиба → плечо
  { x: 10, y: 4 }, { x: 9, y: 8 }, { x: 10, y: 12 }, // пройма (не симметрично)
  { x: 10, y: 40 }, { x: 0, y: 40 },   // боковой шов и низ
];
const widened = fullPanelOutline(half);
ok(near(bbox(widened).w, 20, 0.2), `половина развёрнута: ширина ${bbox(widened).w.toFixed(1)} ≈ 20`);
ok(near(bbox(widened).h, 40, 0.2), "высота половины сохраняется");

// принудительно «не разворачивать» — остаётся половина
ok(near(bbox(fullPanelOutline(half, false)).w, 10, 0.2), "mirror: false оставляет половину");

// --- выбор деталей: перед/спинка, без рукавов и обтачек
const piece = (name: string, pts: P[]): SketchPiece => ({ name, outline: { points: pts }, area: 1000 });
const pieces: SketchPiece[] = [
  piece("Рукав", [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }]),
  piece("Обтачка горловины переда", [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }]),
  piece("Перед", full),
  piece("Спинка", full.map((p) => ({ x: p.x, y: p.y }))),
];
ok(pickPanelPiece(pieces, "front")?.name === "Перед", "перед выбран, рукав и обтачка пропущены");
ok(pickPanelPiece(pieces, "back")?.name === "Спинка", "спинка выбрана");

// --- SVG рисунка: 600×800, обе стороны, без служебных деталей
const sk = garmentSketchSvg(pieces);
ok(!!sk.front && sk.front.includes('width="600"') && sk.front.includes('height="800"'), "SVG переда 600×800");
ok(!!sk.back, "SVG спинки есть");
ok(sk.front!.includes("<path ") && sk.front!.includes('stroke-width="1.8"'), "контур с линией 1.8 px");
ok(sk.used.front === "Перед" && sk.used.back === "Спинка", "в рисунок пошли перед и спинка");
ok(garmentSketchSvg([pieces[0]]).front === null, "без детали переда рисунка нет");

// --- вытачки: на контуре (щель) и внутри детали рисуются линиями, а не теряются
const dartPiece: SketchPiece = {
  name: "Перед",
  area: 1000,
  outline: { points: [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 11, y: 0 },
    { x: 20, y: 0 }, { x: 20, y: 30 }, { x: 0, y: 30 },
  ] },
  inner: [{ points: [{ x: 8, y: 12 }, { x: 7.5, y: 18 }, { x: 8, y: 24 }, { x: 8.5, y: 18 }, { x: 8, y: 12 }] }],
};
const dartSvg = garmentSketchSvg([dartPiece]).front!;
ok(dartSvg.includes('stroke-width="1.1"'), "вытачки нарисованы тонкой линией");
ok((dartSvg.match(/stroke-width="1.1"/g) ?? []).length >= 2, "и вытачка контура, и внутренняя вытачка");

// --- линия середины у симметричной детали (по запросу; по умолчанию не рисуется)
const withAxis = garmentSketchSvg([pieces[2]], { centerLine: true }).front!;
ok(withAxis.includes("stroke-dasharray"), "линия середины переда — штриховая");
const asym = garmentSketchSvg([{ name: "Перед", outline: { points: [
  { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 22, y: 5 }, { x: 20, y: 10 }, { x: 0, y: 10 }, { x: 2, y: 5 },
] }, area: 10 }]).front!;
ok(!asym.includes("stroke-dasharray"), "у несимметричной детали линии середины нет");

// --- круглая горловина вместо V-образного «шва вытачки»
const vNeck: { x: number; y: number }[] = [
  { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 12 }, { x: 12, y: 0 }, { x: 20, y: 0 },
  { x: 20, y: 40 }, { x: 0, y: 40 },
];
const rounded = roundNeckline(vNeck, 10);
const centerY = Math.max(...rounded.filter((p) => Math.abs(p.x - 10) < 0.5).map((p) => p.y));
ok(centerY < 12, `V-образная горловина заменена дугой (${centerY.toFixed(1)} < 12)`);
const shallow = roundNeckline(vNeck.map((p) => (p.y === 12 ? { ...p, y: 4 } : p)), 10);
ok(Math.max(...shallow.filter((p) => Math.abs(p.x - 10) < 0.5).map((p) => p.y)) <= 4.5, "уже круглая горловина не перестраивается");

// --- «надетый» вид изделия: общий контур переда/спинки, узкая пройма, вытачки
const flat = garmentFlatSvg(pieces);
ok(!!flat.front && !!flat.back, "вид изделия: есть перед и спинка");
ok(flat.front!.includes('width="600"') && flat.front!.includes('height="800"'), "вид изделия: 600×800");
ok(flat.used.front === "Перед" && flat.used.back === "Спинка", "вид изделия: детали переда/спинки");
ok(flat.front!.includes('stroke-width="1.1"'), "вид изделия: вытачки нарисованы");

if (failed) throw new Error("рисунок изделия: есть ошибки");
console.log("все проверки рисунка пройдены");
