import { useMemo, useState } from "react";

const n2 = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");

/** Имя как в .rb: движок переименовал par_N в opt_N, конструктору привычнее исходное. */
const rbName = (k: string) => k.replace(/^opt_/, "par_");

/** Кратко: что лежит в переменной (число, точка, длина линии…). */
function show(v: unknown): { kind: string; text: string } {
  if (v === undefined) return { kind: "значение", text: "0 (не задана)" };
  if (typeof v === "number") return { kind: "число", text: n2(v) };
  if (typeof v === "string") return { kind: "значение", text: v };
  if (!v || typeof v !== "object") return { kind: "значение", text: String(v) };
  const o = v as Record<string, unknown>;
  if (o.kind === "piece") return { kind: "деталь", text: "деталь" };
  if ("center" in o && "radius" in o) return { kind: "линия", text: `дуга, радиус ${n2(Number(o.radius))}` };
  if (Array.isArray(o.points)) return { kind: "линия", text: `длина ${n2(Number(o.length))}${typeof o.angle1 === "number" ? `, угол ${n2(o.angle1 as number)}°` : ""}` };
  if ("p1" in o && "p2" in o) { const a = o.p1 as { x: number; y: number }, b = o.p2 as { x: number; y: number }; return { kind: "линия", text: `отрезок, длина ${n2(Math.hypot(b.x - a.x, b.y - a.y))}` }; }
  if (typeof o.x === "number" && typeof o.y === "number") return { kind: "точка", text: `x ${n2(o.x)}; y ${n2(o.y)}` };
  return { kind: "значение", text: "…" };
}

/**
 * «Просмотр значений переменных» (как в Леко): всё, что считается в строках построения. Клик по строке открывает код с расчётом.
 */
export function VarsPopup({ vars, lines, rubyOf, onPick, onClose, onSetRange }: {
  vars: Record<string, unknown>; lines: Record<string, number>;
  rubyOf: (name: string) => { where: string; text: string } | null;
  onPick: (name: string) => void; onClose: () => void;
  /** Записать новую правую часть диапазона прибавки (выражение из .rb) в текст построения; false — строку не нашли. */
  onSetRange?: (easeKey: string, which: "min" | "max", rhs: string) => boolean;
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"все" | "число" | "точка" | "линия">("все");
  const [saved, setSaved] = useState<string | null>(null);
  // «Прибавки» рядом с переменными: покупательские прибавки ease_* и их диапазоны ease_*_min…_max.
  // Диапазон берём из тех же переменных, что считает .rb, поэтому при правке скрипта он виден сразу.
  const [tab, setTab] = useState<"переменные" | "прибавки">("переменные");
  const eases = useMemo(() => Object.keys(vars)
    .filter((k) => /^ease_/.test(k) && !/_(min|max)$/.test(k))
    .map((k) => {
      const min = vars[`${k}_min`];
      const max = vars[`${k}_max`];
      const fmt = (v: unknown) => (typeof v === "number" ? n2(v) : typeof v === "string" ? v : undefined);
      return { k, value: show(vars[k]).text, range: fmt(min) !== undefined && fmt(max) !== undefined ? `${fmt(min)}…${fmt(max)}` : undefined };
    })
    .sort((a, b) => a.k.localeCompare(b.k, "ru")), [vars]);
  // порядок как в .rb: по файлу, затем по номеру строки; переменные без файла — в конце
  const rows = useMemo(() => Object.keys(vars).filter((k) => lines[k] !== undefined)
    .map((k) => ({ k, ...show(vars[k]), ruby: rubyOf(k) }))
    .sort((a, b) => {
      const fa = a.ruby?.where ?? "", fb = b.ruby?.where ?? "";
      if (!fa && !fb) return (lines[a.k] ?? 0) - (lines[b.k] ?? 0);
      if (!fa) return 1;
      if (!fb) return -1;
      const [fileA, lineA] = fa.split(":");
      const [fileB, lineB] = fb.split(":");
      if (fileA !== fileB) return fileA.localeCompare(fileB, "ru");
      return Number(lineA) - Number(lineB);
    }), [vars, lines, rubyOf]);
  const ql = q.trim().toLowerCase();
  const shown = rows.filter((r) => (kind === "все" || r.kind === kind) && (!ql || r.k.toLowerCase().includes(ql) || rbName(r.k).toLowerCase().includes(ql) || r.text.toLowerCase().includes(ql) || (r.ruby?.text ?? "").toLowerCase().includes(ql)));
  return (
    <div data-vars-popup style={{ position: "fixed", right: 16, top: 90, width: 640, maxWidth: "calc(100vw - 32px)", maxHeight: "70vh", display: "flex", flexDirection: "column", zIndex: 60, background: "#fff", border: "1px solid #8fa89a", borderRadius: 6, boxShadow: "0 8px 28px rgba(0,0,0,.3)" }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", padding: "6px 8px", borderBottom: "1px solid #dfe8e2", flexWrap: "wrap" }}>
        <b style={{ fontSize: 13, color: "#2f6f4f" }}>Значения переменных</b>
        <button onClick={() => setTab("переменные")} style={{ fontSize: 12, fontWeight: tab === "переменные" ? "bold" : "normal", background: tab === "переменные" ? "#e3efe8" : undefined }}>Переменные</button>
        <button onClick={() => setTab("прибавки")} style={{ fontSize: 12, fontWeight: tab === "прибавки" ? "bold" : "normal", background: tab === "прибавки" ? "#e3efe8" : undefined }}>Прибавки</button>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="поиск: имя, значение, строка" style={{ flex: 1, minWidth: 140, fontSize: 12 }} />
        {(["все", "число", "точка", "линия"] as const).map((x) => (
          <button key={x} onClick={() => setKind(x)} style={{ fontSize: 11.5, fontWeight: kind === x ? "bold" : "normal", background: kind === x ? "#e3efe8" : undefined }}>{x}</button>
        ))}
        <button onClick={onClose} title="Закрыть (Esc)" style={{ fontSize: 12 }}>✕</button>
      </div>
      <div style={{ fontSize: 11, color: "#6b7d73", padding: "3px 8px" }}>{tab === "переменные" ? <>Клик по строке — откроется код с расчётом. Показано {shown.length} из {rows.length}.</> : <>Прибавки покупателя (ease_*): текущее значение и диапазон из .rb — правь диапазон в скрипте, он обновится здесь.</>}</div>
      {tab === "переменные" ? (
        <div style={{ overflowY: "auto", fontFamily: "monospace", fontSize: 12 }}>
          {shown.map((r) => (
            <div key={r.k} onClick={() => onPick(r.k)} title={r.ruby ? `${r.ruby.where}\n${r.ruby.text}` : undefined}
              style={{ display: "grid", gridTemplateColumns: "130px 190px 1fr", gap: 8, padding: "2px 8px", cursor: "pointer", borderBottom: "1px solid #f0f4f1" }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "#eef6f1"; }} onMouseLeave={(e) => { e.currentTarget.style.background = ""; }}>
              <span style={{ color: "#1f2d28", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={rbName(r.k) !== r.k ? `в движке: ${r.k}` : undefined}>{rbName(r.k)}</span>
              <span style={{ color: r.kind === "число" ? "#0b5d8a" : "#2f6f4f", whiteSpace: "nowrap" }}>{r.text}</span>
              <span style={{ color: r.ruby ? "#8a9a92" : "#b08050", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.ruby ? `${r.ruby.where.replace(/^.*\//, "")}: ${r.ruby.text.trim()}` : "нет в тексте — задаётся снаружи"}</span>
            </div>
          ))}
          {shown.length === 0 && <div style={{ padding: 10, color: "#8a9a92" }}>Ничего не найдено.</div>}
        </div>
      ) : (
        <div style={{ overflowY: "auto", fontFamily: "monospace", fontSize: 12 }}>
          {eases.filter((e) => !q.trim() || e.k.toLowerCase().includes(q.trim().toLowerCase())).map((e) => {
            const rmin = rubyOf(`${e.k}_min`);
            const rmax = rubyOf(`${e.k}_max`);
            const where = rmin?.where ?? rubyOf(e.k)?.where;
            // Диапазон — не фиксированное число, а выражение от мерок (P.PK_31_33 - 3, длина участка * 1.2).
            // Поэтому правим только хвост «± число», а база (зависимость от мерок) остаётся как в .rb.
            const rhsOf = (which: "min" | "max") => {
              const r = rubyOf(`${e.k}_${which}`);
              if (!r) return "";
              const eq = r.text.lastIndexOf("=");
              return (eq >= 0 ? r.text.slice(eq + 1) : r.text).replace(/;\s*$/, "").trim();
            };
            const split = (which: "min" | "max"): { base: string; offset: number } | null => {
              const m = rhsOf(which).match(/^(.*?)\s*([+-])\s*(\d+(?:[.,]\d+)?)\s*$/);
              if (!m || !m[1].trim()) return null;
              return { base: m[1].trim(), offset: Number((m[2] === "-" ? "-" : "") + m[3].replace(",", ".")) };
            };
            const commit = (which: "min" | "max", rhs: string) => {
              if (!onSetRange) return;
              if (!rhs || rhs.replace(/\s+/g, "") === rhsOf(which).replace(/\s+/g, "")) return; // не меняли
              const ok = onSetRange(e.k, which, rhs);
              setSaved(ok ? `${e.k}_${which}` : null);
              if (ok) setTimeout(() => setSaved(null), 1500);
            };
            return (
              <div key={e.k} style={{ display: "grid", gridTemplateColumns: "1fr 60px 120px 120px 14px", gap: 6, padding: "3px 8px", borderBottom: "1px solid #f0f4f1", alignItems: "center" }}>
                <span onClick={() => onPick(rmin ? `${e.k}_min` : e.k)} title={where ? `Открыть в коде: ${where}` : undefined}
                  style={{ color: "#1f2d28", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: "pointer" }}>
                  <span style={{ textDecoration: "underline dotted" }}>{e.k.replace(/^ease_/, "").replace(/_/g, " ")}</span>
                  {where && <span style={{ color: "#8a9a92", fontSize: 10.5 }}> · {where.replace(/^.*\//, "")}</span>}
                  {(rmin || rmax) && <div style={{ color: "#9aa8a1", fontSize: 10.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {rmin ? rmin.text.trim() : "…"}  /  {rmax ? rmax.text.trim() : "…"}
                  </div>}
                </span>
                <span style={{ color: "#0b5d8a", whiteSpace: "nowrap" }}>{e.value}</span>
                {(["min", "max"] as const).map((which) => {
                  const part = split(which);
                  const rhs = rhsOf(which);
                  if (part) {
                    return (
                      <span key={which} title={`${rhs}   (правится только число в конце, база остаётся)`} style={{ display: "flex", alignItems: "center", gap: 2, overflow: "hidden" }}>
                        <input type="number" step="0.1" defaultValue={String(Math.round(part.offset * 1000) / 1000)}
                          onKeyDown={(ev) => {
                            if (ev.key !== "Enter") return;
                            const v = Number((ev.target as HTMLInputElement).value.replace(",", "."));
                            if (!Number.isFinite(v)) return;
                            commit(which, `${part.base} ${v < 0 ? "-" : "+"} ${Math.abs(v)}`);
                            (ev.target as HTMLInputElement).blur();
                          }}
                          onBlur={(ev) => {
                            const v = Number(ev.target.value.replace(",", "."));
                            if (!Number.isFinite(v) || Math.abs(v - part.offset) < 1e-9) return;
                            commit(which, `${part.base} ${v < 0 ? "-" : "+"} ${Math.abs(v)}`);
                          }}
                          style={{ width: 58, fontFamily: "monospace", fontSize: 11.5, padding: "1px 3px", border: "1px solid #cfe0d6", borderRadius: 3, color: "#0b5d8a" }} />
                      </span>
                    );
                  }
                  // нет хвоста «± число» — диапазон задан выражением, только показать и открыть в коде
                  return (
                    <span key={which} onClick={() => onPick(`${e.k}_${which}`)} title={`${rhs || "нет в тексте"} — диапазон задан выражением, правьте в коде`}
                      style={{ color: "#8a9a92", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: "pointer", fontSize: 11 }}>
                      {rhs ? rhs.slice(0, 18) + (rhs.length > 18 ? "…" : "") : "—"}
                    </span>
                  );
                })}
                <span style={{ color: "#2f6f4f", fontSize: 11 }}>{saved === `${e.k}_min` || saved === `${e.k}_max` ? "✓" : ""}</span>
              </div>
            );
          })}
          {eases.length === 0 && <div style={{ padding: 10, color: "#8a9a92" }}>В этом построении нет прибавок ease_*.</div>}
        </div>
      )}
    </div>
  );
}
