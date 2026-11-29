import { dropContourSpikes, fullPanelOutline, garmentSketchSvg, pickPanelPiece, type SketchPiece } from "../sketch.js";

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
ok(sk.front!.includes("<path ") && sk.front!.includes("stroke-width=\"2\""), "контур с линией 2 px");
ok(sk.used.front === "Перед" && sk.used.back === "Спинка", "в рисунок пошли перед и спинка");
ok(garmentSketchSvg([pieces[0]]).front === null, "без детали переда рисунка нет");

if (failed) throw new Error("рисунок изделия: есть ошибки");
console.log("все проверки рисунка пройдены");
