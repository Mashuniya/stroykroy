import { normalizeName, type GradingPath, type GradingPiece } from "./gradingModel";
import {
  computeIncrement,
  type Alignment, type GradeAnchor, type IncrementResult,
} from "./gradingIncrement";
import { GRADING_POINTS } from "./gradingPoints";

/**
 * Опорная точка выравнивания для деталей 52-го размера:
 * верх и юбки — середина переда/спинки (верх переда — центральная метка талии),
 * пояса — середина переда/спинки, рукав — нижний передний угол Р4.
 * Это та же точка, которую превью показывает красным кольцом.
 */
export function beltCenterAnchor(base: GradingPiece): GradeAnchor | undefined {
  const outer = base.paths[base.outer]?.points;
  if (!outer?.length) return undefined;
  const xs = outer.map((q) => q.x);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  // Середина пояса — открытая вертикальная линия ~3 см внутри детали, а не вершина шва:
  // именно её пользователь видит как «линию середины пояса».
  for (let i = 0; i < base.paths.length; i++) {
    const p = base.paths[i];
    if (p.closed || p.points.length !== 2) continue;
    const [a, b] = p.points;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1.5 || len > 6) continue;
    if (Math.abs((a.x + b.x) / 2 - cx) < 1) return { path: i, vertex: 0 };
  }
  return undefined;
}

export function waistAnchorFor(base: GradingPiece): GradeAnchor | undefined {
  const n = normalizeName(base.name);
  // У поясов ось симметрии — внутренняя центральная метка. Сам же красный
  // ориентир выносим на видимый шов (ближайшая к метке вершина): тогда кольцо
  // стоит на контуре, а не висит внутри пояса. Шаг градации при этом не меняется:
  // обе точки лежат на одной вертикали середины.
  if (n.includes("пояс")) {
    const mark = beltCenterAnchor(base);
    const p = mark ? base.paths[mark.path]?.points[mark.vertex] : undefined;
    const seamPts = base.seam !== null ? base.paths[base.seam]?.points : undefined;
    if (p && seamPts?.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < seamPts.length; i++) {
        const d = (seamPts[i].x - p.x) ** 2 + (seamPts[i].y - p.y) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      return { path: base.seam as number, vertex: bi };
    }
    return mark;
  }
  // Обтачки горловины: ось симметрии — внутренняя линия PATH 4 (середина спинки/переда).
  // Но сама опора для совмещения размеров должна лежать на ВИДИМОМ контуре —
  // в точке пересечения оси с линией шва. Иначе красное кольцо оказывается внутри
  // детали, а контуры размеров у него визуально не сходятся.
  if (n.startsWith("обтачка горловины") || n.includes("ярлыка обтачки горловины")) {
    const mark = base.paths[4]?.points?.[0];
    const seamPts = base.seam !== null ? base.paths[base.seam]?.points : undefined;
    if (mark && seamPts?.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < seamPts.length; i++) {
        const d = (seamPts[i].x - mark.x) ** 2 + (seamPts[i].y - mark.y) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      return { path: base.seam as number, vertex: bi };
    }
    return { path: 4, vertex: 0 };
  }
  // Середина переда — именно метка/надлечка на талии, а не просто точка на линии шва:
  // короткая внутренняя линия PATH 5; её конец 0 лежит на талии (48.64; 99.43).
  // М/Р ВЫТАЧЕК ПЕРЕДА — та же деталь переда, для неё опора должна быть такой же.
  if (n === "перед 2 дет" || n.includes("вытачек переда")) return { path: 5, vertex: 0 };
  // Середина юбки переда — центральная надсечка (PATH 6, конец 0 на талии).
  if (n.startsWith("нижняя часть переда")) return { path: 6, vertex: 0 };
  // Рукав выравниваем по нижнему переднему углу рукава (Р4): тогда
  // высшая точка оката (Р1) свободна для правки посадки. Раньше опорой была
  // Р1, и для изменения оката приходилось двигать несколько соседних точек.
  // На нижнем срезе нет отдельной центральной точки — берём крайнюю.
  if (n === "рукав 2 дет") return { path: 8, vertex: 15 };
  const code =
    n.startsWith("нижняя часть спинки") ? "З1" :
    n === "спинка 2 дет" ? "С6" : "";
  const p = code ? GRADING_POINTS.find((x) => x.code === code) : undefined;
  return p ? { path: p.path, vertex: p.vertex } : undefined;
}

/** Досовмещает выбранную точку/метку после обычного выравнивания (включая внутренние линии-метки). */
export function anchorAlignment(src: GradingPiece, tgt: GradingPiece, a: Alignment, anchor?: GradeAnchor): Alignment {
  if (!anchor) return a;
  const tp = tgt.paths[anchor.path]?.points[anchor.vertex];
  if (!tp) return a;
  let sp: GradingPath | undefined;
  if (anchor.path === tgt.outer) sp = src.paths[src.outer];
  else if (tgt.seam !== null && anchor.path === tgt.seam && src.seam !== null) sp = src.paths[src.seam];
  else sp = src.paths[anchor.path];
  if (!sp?.points.length) return a;
  const r = a.angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const rot = sp.points.map((q) => ({ x: q.x * c - q.y * s, y: q.x * s + q.y * c }));
  // Внутренние метки (центральная линия пояса, надсечка юбки, осевая обтачки):
  // у разных размеров порядок вершин линии может быть обратным. Поэтому из всех
  // сдвигов, ставящих какую-то вершину метки на tp, выбираем тот, при котором
  // ВСЯ метка ложится на базовую, а не только одна её точка.
  const isInner = anchor.path !== tgt.outer && !(tgt.seam !== null && anchor.path === tgt.seam);
  if (isInner && tgt.paths[anchor.path]) {
    const T = tgt.paths[anchor.path].points;
    const angles = [a.angle];
    // Если метка — короткая линия (ось обтачки, полоска талии), выравниваем и её НАКЛОН:
    // у обтачки переда автоподбор оставлял наклон ~4°, и концы осевой линии расходились.
    if (T.length === 2 && rot.length === 2) {
      const sdx = rot[1].x - rot[0].x, sdy = rot[1].y - rot[0].y;
      const tdx = T[1].x - T[0].x, tdy = T[1].y - T[0].y;
      let da = (Math.atan2(tdy, tdx) - Math.atan2(sdy, sdx)) * 180 / Math.PI;
      while (da > 90) da -= 180;
      while (da <= -90) da += 180;
      if (Math.abs(da) > 0.01) angles.push(a.angle + da);
    }
    let best: Alignment | null = null, bestScore = Infinity;
    for (const ang of angles) {
      const rr = ang * Math.PI / 180, cc = Math.cos(rr), ss = Math.sin(rr);
      const rp = sp.points.map((q) => ({ x: q.x * cc - q.y * ss, y: q.x * ss + q.y * cc }));
      for (const v of rp) {
        const dx = tp.x - v.x, dy = tp.y - v.y;
        const S = rp.map((q) => ({ x: q.x + dx, y: q.y + dy }));
        let score = 0;
        for (const p of T) score += Math.min(...S.map((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2));
        for (const q of S) score += Math.min(...T.map((p) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2));
        if (score < bestScore) { bestScore = score; best = { ...a, angle: ang, dx, dy }; }
      }
    }
    if (best) return best;
  }
  // У юбки спинки (З1) номера вершин шва совпадают во всех размерах.
  // «Ближайшая» вершина у части размеров оказывается соседней (на 2 см ниже по
  // шву), поэтому берём именно соответствующую вершину по индексу.
  const anchorName = normalizeName(tgt.name);
  if (tgt.seam !== null && anchor.path === tgt.seam && rot[anchor.vertex] && anchorName.startsWith("нижняя часть спинки")) {
    const qv = rot[anchor.vertex];
    return { ...a, dx: tp.x - qv.x, dy: tp.y - qv.y };
  }
  // Обтачки горловины: угол выравнивания берём по осевой линии PATH 4 (он же
  // задаёт симметричный ряд слоёв), а саму метку ставим на шов. Вершину ищем
  // по доле длины шва, а не по номеру: у 44-го в шве 19 вершин вместо 18.
  if (tgt.seam !== null && anchor.path === tgt.seam && (anchorName.startsWith("обтачка горловины") || anchorName.includes("ярлыка обтачки горловины"))) {
    let ang = a.angle;
    const T4 = tgt.paths[4]?.points, S4 = src.paths[4]?.points;
    if (T4?.length === 2 && S4?.length === 2) {
      const rr = a.angle * Math.PI / 180, cc = Math.cos(rr), ss = Math.sin(rr);
      const sdx = (S4[1].x - S4[0].x) * cc - (S4[1].y - S4[0].y) * ss;
      const sdy = (S4[1].x - S4[0].x) * ss + (S4[1].y - S4[0].y) * cc;
      let da = (Math.atan2(T4[1].y - T4[0].y, T4[1].x - T4[0].x) - Math.atan2(sdy, sdx)) * 180 / Math.PI;
      while (da > 90) da -= 180;
      while (da <= -90) da += 180;
      if (Math.abs(da) > 0.01) ang += da;
    }
    const arcFraction = (P: { x: number; y: number }[], idx: number) => {
      let total = 0;
      for (let i = 0; i < P.length; i++) { const j = (i + 1) % P.length; total += Math.hypot(P[j].x - P[i].x, P[j].y - P[i].y); }
      if (total < 1e-12) return 0;
      let s = 0;
      for (let i = 0; i < idx; i++) { const j = (i + 1) % P.length; s += Math.hypot(P[j].x - P[i].x, P[j].y - P[i].y); }
      return s / total;
    };
    const tf = arcFraction(tgt.paths[anchor.path].points, anchor.vertex);
    let bi = 0, bd = Infinity;
    for (let i = 0; i < sp.points.length; i++) {
      const raw = Math.abs(arcFraction(sp.points, i) - tf);
      const d = Math.min(raw, 1 - raw);
      if (d < bd) { bd = d; bi = i; }
    }
    const rr = ang * Math.PI / 180, cc = Math.cos(rr), ss = Math.sin(rr);
    const q = sp.points[bi];
    const qx = q.x * cc - q.y * ss, qy = q.x * ss + q.y * cc;
    return { ...a, angle: ang, dx: tp.x - qx, dy: tp.y - qy };
  }
  // Контурные опоры: совмещаем именно вершину с той же вершиной базовой детали.
  const tx = tp.x - a.dx, ty = tp.y - a.dy;
  let q = rot[0], bd = Infinity;
  for (const v of rot) { const d = (v.x - tx) ** 2 + (v.y - ty) ** 2; if (d < bd) { bd = d; q = v; } }
  return { ...a, dx: tp.x - q.x, dy: tp.y - q.y };
}

/**
 * Считает полное приращение детали с ЯВНЫМ опорным выравниванием: поле Δ
 * пересобирается при том же угле и сдвиге, а опорная вершина обнуляется.
 * Именно этот результат используется и в findIncrements, и для карты Δ в разделе 6,
 * поэтому нулевой отсчёт у них совпадает с красной опорной точкой превью.
 */
export function computeAnchoredIncrement(
  src: GradingPiece,
  base: GradingPiece,
  forcedAngle: number | undefined,
  globalAngle: number,
  anchor: GradeAnchor | undefined,
): IncrementResult {
  let inc = computeIncrement(src, base, forcedAngle);
  if (globalAngle !== 0) inc = computeIncrement(src, base, inc.alignment.angle + globalAngle);
  if (!anchor) return inc;

  // То же выравнивание, что и на превью: сначала совмещаем выбранную метку
  // (всю линию-метку, а не произвольную точку на ней), затем пересчитываем Δ.
  let aa = anchorAlignment(src, base, inc.alignment, anchor);
  // Пересобираем поле уже с ЯВНЫМ опорным выравниванием (угол + сдвиг):
  // matchPaths должен сопоставлять надсечки при том же сдвиге, иначе
  // симметричные метки могут поменяться местами и «заскакать».
  for (let pass = 0; pass < 2; pass++) {
    const same = Math.abs(aa.angle - inc.alignment.angle) < 0.001
      && Math.abs(aa.dx - inc.alignment.dx) < 0.01
      && Math.abs(aa.dy - inc.alignment.dy) < 0.01;
    if (same) break;
    inc = computeIncrement(src, base, aa.angle, anchor, aa);
    aa = anchorAlignment(src, base, inc.alignment, anchor);
  }
  const sx = aa.dx - inc.alignment.dx, sy = aa.dy - inc.alignment.dy;
  if (sx || sy) for (const p of inc.paths) for (const q of p.delta) { q.x -= sx; q.y -= sy; }
  inc.alignment = aa;
  // Сглаживание могло слегка изменить Δ именно в опорной вершине.
  // Досовмещаем её ещё раз, чтобы новые размеры проходили через точку опоры.
  const ad = inc.paths[anchor.path]?.delta[anchor.vertex];
  if (ad) {
    // ad — тот же объект, что q в своей вершине. Берём числа заранее,
    // иначе после q.x -= ad.x обнулим ad и остальные пути не сдвинем.
    const adx = ad.x, ady = ad.y;
    for (const p of inc.paths) for (const q of p.delta) { q.x -= adx; q.y -= ady; }
  }
  const od = inc.paths[base.outer]?.delta ?? [];
  let sum = 0, mx = 0;
  for (const q of od) { const v = Math.hypot(q.x, q.y); sum += v; mx = Math.max(mx, v); }
  inc.avg = od.length ? sum / od.length : 0; inc.max = mx;
  return inc;
}
