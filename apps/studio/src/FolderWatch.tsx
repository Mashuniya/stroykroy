import { useCallback, useEffect, useRef, useState } from "react";
import { leko } from "@stroykroy/pattern-engine";

/**
 * «Папка VS Code»: алгоритмы пишутся в VS Code (.rb). Мастерская следит за папкой и сама читает изменившийся .rb
 * (вместе с require "parts/…") — прямо на Ruby, без промежуточного .alg и без Leko. Старые .alg подхватываются, пока рядом нет одноимённого .rb. Следит сервер мастерской (npm run studio:dev), поэтому
 * в собранной версии без этого сервера блок не показывается.
 */
interface FileInfo { name: string; mtime: number }
interface State { dir: string; exists: boolean; files: FileInfo[]; focusMode?: boolean }
interface LogLine { t: string; text: string; bad?: boolean }

const AUTO_KEY = "stroykroy:watch-auto";
const clock = () => new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const isCatalogFile = (n: string) => /^(каталог|catalog)\.txt$/i.test(n);

export default function FolderWatch(p: {
  onFile: (name: string, text: string, switchTo: boolean, res?: leko.AlgImportResult, rb?: { dir: string; segments: leko.RbSegment[] }) => string;
  /** Файл «каталог.txt»: паспорта изделий (раздел, цена, рукава…). Возвращает итог и список замечаний. */
  onCatalog?: (text: string) => { msg: string; problems: string[] };
  /** Файлы, из которых взяты построения в списке мастерской, и «убрать из списка те, которых уже нет в папке». */
  repoFiles?: string[];
  onPrune?: (missing: string[]) => void;
  /** Файл «модели.json» изменился снаружи (git pull, коллега). */
  onModelsFile?: () => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);
  const [allFiles, setAllFiles] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // какой файл сейчас читается и строится
  const [auto, setAuto] = useState<boolean>(() => { try { return localStorage.getItem(AUTO_KEY) !== "0"; } catch { return true; } });
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const onFileRef = useRef(p.onFile);
  onFileRef.current = p.onFile;
  const onModelsRef = useRef(p.onModelsFile);
  onModelsRef.current = p.onModelsFile;
  const onCatalogRef = useRef(p.onCatalog);
  onCatalogRef.current = p.onCatalog;

  const addLog = (text: string, bad = false) => setLog((l) => [{ t: clock(), text, bad }, ...l].slice(0, 6));

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/__watch/state");
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) { setAvailable(false); return; }
      const s = (await r.json()) as State;
      setState(s); setAvailable(true);
    } catch { setAvailable(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  // Вывод чертежа вперёд: сервер по Ctrl+S открывает страницу заново, новая вкладка просит старые закрыться.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const id = Math.random().toString(36).slice(2);
    const ch = new BroadcastChannel("stroykroy-tab");
    ch.onmessage = (ev) => {
      if (ev.data?.type === "new-tab" && ev.data.id !== id) { try { window.close(); } catch { /* вкладку закрыть нельзя — останется */ } }
    };
    const u = new URL(window.location.href);
    if (u.searchParams.has("fromsave")) {
      ch.postMessage({ type: "new-tab", id });
      u.searchParams.delete("fromsave");
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
    return () => ch.close();
  }, []);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastMain = useRef<string | null>(null);
  const pending = useRef<Set<string>>(new Set());
  const burstTimer = useRef<number | null>(null);
  const seq = useRef(0); // номер последнего запроса: ответы на более старые запросы выбрасываем (иначе медленный файл перебьёт тот, что открыли позже)

  const readText = async (name: string): Promise<string> => {
    const r = await fetch("/__watch/file?name=" + encodeURIComponent(name));
    if (!r.ok) throw new Error(`файл «${name}» не прочитался`);
    return leko.decodeAlg(new Uint8Array(await r.arrayBuffer()));
  };

  const load = useCallback(async (name: string, switchTo: boolean) => {
    setBusy(name);
    const my = ++seq.current;
    try {
      if (isCatalogFile(name)) {
        const text = await readText(name);
        const r = onCatalogRef.current?.(text);
        if (r) { addLog(`${name} — ${r.msg}`); r.problems.slice(0, 4).forEach((x) => addLog(x, true)); if (r.problems.length > 4) addLog(`…и ещё замечаний: ${r.problems.length - 4}`, true); }
        return;
      }
      if (/\.rb$/i.test(name)) {
        // файл из вложенной папки (parts/…) — это часть; перестраиваем последний открытый основной файл
        const main = name.includes("/") ? lastMain.current : name;
        if (!main) { addLog(`${name} — часть изменена; откройте основной файл`); return; }
        lastMain.current = main;
        const src = await leko.loadRb(main, readText);
        if (my !== seq.current) return; // уже нажали другой файл
        const res = leko.rbToScript(src.text, { title: main, inputsAsConstants: true });
        const msg = onFileRef.current(main, src.text, switchTo, res, { dir: stateRef.current?.dir ?? "", segments: src.segments });
        addLog(`${main}${main !== name ? " (изменён " + name + ")" : ""} — ${msg}` + (src.missing.length ? ` · не найдены: ${src.missing.join(", ")}` : ""));
        return;
      }
      // старый .alg: пропускаем, если рядом есть одноимённый .rb — он главнее
      const base = name.replace(/\.alg$/i, "").toLowerCase();
      if ((stateRef.current?.files ?? []).some((f) => f.name.toLowerCase() === base + ".rb")) return;
      const text = await readText(name);
      if (my !== seq.current) return;
      const msg = onFileRef.current(name, text, switchTo);
      addLog(`${name} — ${msg}`);
    } catch (e) {
      addLog(`${name} — не удалось: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      // индикатор гаснет после того, как чертёж перерисовался (кадр не наступит, пока браузер занят построением)
      requestAnimationFrame(() => requestAnimationFrame(() => setBusy(null)));
    }
  }, []);

  // Тихая загрузка основного .rb: не переключает чертёж и не трогает «последний открытый» файл (для пакетной загрузки)
  const repoRef = useRef<string[]>(p.repoFiles ?? []);
  repoRef.current = p.repoFiles ?? [];
  const loadQuiet = useCallback(async (name: string): Promise<boolean> => {
    try {
      const src = await leko.loadRb(name, readText);
      const res = leko.rbToScript(src.text, { title: name, inputsAsConstants: true });
      onFileRef.current(name, src.text, false, res, { dir: stateRef.current?.dir ?? "", segments: src.segments });
      return true;
    } catch (e) { addLog(`${name} — не удалось: ${e instanceof Error ? e.message : String(e)}`, true); return false; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // При подключении папки загружаем в мастерскую все её изделия (.rb в корне), но НИЧЕГО не открываем:
  // у каждого своя папка и свои изделия, чертёж переключается только на то, что вы сами открыли или сохранили.
  const bulkDir = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []); // в режиме разработки React монтирует дважды — флаг возвращаем
  const [bulk, setBulk] = useState<string | null>(null); // «загружаю изделия из папки: 12 из 55»
  const loadAll = useCallback(async (names: string[]) => {
    let ok = 0;
    for (let i = 0; i < names.length; i++) {
      if (!mounted.current) return;
      setBulk(`загружаю алгоритмы из папки: ${i + 1} из ${names.length} (${names[i].replace(/\.rb$/i, "")})`);
      await new Promise((r) => setTimeout(r, 60)); // даём странице дышать между большими построениями
      if (await loadQuiet(names[i])) ok++;
    }
    setBulk(null);
    addLog(`загружено алгоритмов из папки: ${ok} из ${names.length} (не открывались)`);
    // каталог применяем после загрузки изделий, чтобы не было «изделие не загружено»
    const c = stateRef.current?.files.find((x) => isCatalogFile(x.name));
    if (c) void load(c.name, false);
  }, [loadQuiet, load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!available || !state?.exists || !state.dir || bulkDir.current === state.dir) return;
    bulkDir.current = state.dir;
    // все .rb в корне папки, которых ещё нет в мастерской (элементы тоже: рукава, манжеты…). Обновление состояния папки загрузку не прерывает.
    const names = state.files.filter((f) => !f.name.includes("/") && /\.rb$/i.test(f.name) && !repoRef.current.includes(f.name)).map((f) => f.name).sort();
    if (names.length) void loadAll(names);
  }, [available, state?.dir, state?.exists, state?.files, loadAll]);

  // Файлы могли измениться, пока мастерская была закрыта (git pull, правки в VS Code): событий об этом не будет,
  // потому что сервер мастерской запомнил состояние папки уже после изменений. Сравниваем самый свежий mtime
  // в папке с тем, что видели в прошлый раз, и тихо перечитываем загруженные изделия — без кнопки «перечитать все».
  const SEEN_KEY = "stroykroy:watch-max-mtime";
  const seenRef = useRef<{ dir: string; max: number }>({ dir: "", max: 0 });
  const startupChecked = useRef<string | null>(null);
  const saveSeen = useCallback((dir: string, max: number) => {
    const base = seenRef.current.dir === dir ? seenRef.current.max : 0;
    seenRef.current = { dir, max: Math.max(base, max) };
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seenRef.current)); } catch { /* хранилище недоступно */ }
  }, []);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SEEN_KEY);
      if (!raw) return;
      const p = JSON.parse(raw) as { dir?: string; max?: number };
      if (p.dir) seenRef.current = { dir: p.dir, max: Number(p.max) || 0 };
    } catch { /* нет сохранённого состояния */ }
  }, []);
  useEffect(() => {
    if (!available || !state?.exists || !state.dir || startupChecked.current === state.dir) return;
    startupChecked.current = state.dir;
    const newest = state.files.reduce((m, f) => Math.max(m, f.mtime), 0);
    const known = seenRef.current.dir === state.dir ? seenRef.current.max : 0;
    const tracked = Array.from(new Set(repoRef.current)).filter((n) => state.files.some((f) => f.name === n));
    const newOnes = state.files.filter((f) => !f.name.includes("/") && /\.rb$/i.test(f.name) && !repoRef.current.includes(f.name)).length;
    if (known > 0 && newest > known + 500 && tracked.length && newOnes === 0) {
      addLog(`папка обновилась, пока мастерская была закрыта — перечитываю изделия (${tracked.length}), чертёж не переключаю`);
      void loadAll(tracked);
    }
    saveSeen(state.dir, newest);
  }, [available, state, loadAll, saveSeen]);

  // при запуске сразу применяем «каталог.txt», если он есть в папке
  const catalogOnce = useRef(false);
  useEffect(() => {
    if (catalogOnce.current || !state?.dir) return;
    const f = state.files.find((x) => isCatalogFile(x.name));
    if (f) { catalogOnce.current = true; if (!state.files.some((x) => !x.name.includes("/") && /\.rb$/i.test(x.name) && !repoRef.current.includes(x.name))) setTimeout(() => void load(f.name, false), 1500); }
  }, [state, load]);

  useEffect(() => {
    if (!available || !state?.dir) return;
    const es = new EventSource("/__watch/events");
    es.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data) as { type: string; name: string; mtime?: number };
        if (m.type === "focus") { try { window.focus(); } catch { /* браузер не разрешил поднять окно */ } return; }
        if (typeof m.mtime === "number" && stateRef.current?.dir) saveSeen(stateRef.current.dir, m.mtime);
        if (m.type === "changed" && m.name === "модели.json") { onModelsRef.current?.(); return; }
        if (m.type === "changed") {
          pending.current.add(m.name);
          if (burstTimer.current) window.clearTimeout(burstTimer.current);
          burstTimer.current = window.setTimeout(() => {
            const names: string[] = Array.from<string>(pending.current); pending.current.clear();
            if (names.length >= 3) { // много файлов сразу — это git pull или массовая замена: обновляем загруженные изделия тихо, ничего не открывая
              void (async () => {
                const roots = new Set<string>(repoRef.current);
                names.filter((n) => !n.includes("/") && /\.rb$/i.test(n)).forEach((n) => roots.add(n));
                let ok = 0; const have = new Set(stateRef.current?.files.map((f) => f.name) ?? []);
                for (const n of roots) { if (!have.has(n)) continue; await new Promise((r) => setTimeout(r, 100)); if (await loadQuiet(n)) ok++; }
                addLog(`изменилось файлов: ${names.length} (обновление из git) — перечитано изделий: ${ok}, чертёж не переключался`);
              })();
            } else if (autoRef.current) names.forEach((n) => void load(n, true));
          }, 700);
        }
        void refresh();
      } catch { /* мусор в потоке — пропускаем */ }
    };
    return () => es.close();
  }, [available, state?.dir, load, refresh]);

  async function setDir() {
    const r = await fetch("/__watch/dir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: draft }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { addLog((j as { error?: string }).error ?? "Не удалось выбрать папку.", true); return; }
    setOpen(false); addLog("Слежу за папкой: " + draft);
    await refresh();
  }

  if (!available) return null;
  const missingFiles = state?.exists ? Array.from(new Set((p.repoFiles ?? []).filter((n) => !state.files.some((x) => x.name === n)))) : [];
  const box = { margin: "8px 0", padding: "6px 8px", border: "1px solid #dfe8e2", borderRadius: 6, fontSize: 12.5 } as const;
  const watching = !!state?.dir && state.exists;
  return (
    <div style={box} data-folderwatch>
      <b>Папка VS Code</b>{" "}
      {watching
        ? <span style={{ color: "#2a7a4b" }}>● слежу: {state!.dir}</span>
        : <span style={{ color: "#a33" }}>{state?.dir ? "папка не найдена: " + state.dir : "папка не выбрана"}</span>}{" "}
      <button style={{ fontSize: 11 }} onClick={() => { setDraft(state?.dir ?? ""); setOpen(!open); }}>{watching ? "сменить" : "выбрать"}</button>
      {open && (
        <div style={{ marginTop: 4 }}>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="например, E:\sapr\first" style={{ width: "72%" }} onKeyDown={(e) => { if (e.key === "Enter") void setDir(); }} />{" "}
          <button disabled={!draft.trim()} onClick={() => void setDir()}>Следить</button>
          <div style={{ color: "#5a6b62", marginTop: 2 }}>Папка с вашими .rb (подпапка parts тоже учитывается). Сохранили в VS Code — чертёж обновился.</div>
        </div>
      )}
      {watching && (
        <>
          <label style={{ display: "block", marginTop: 4 }}>
            <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); try { localStorage.setItem(AUTO_KEY, e.target.checked ? "1" : "0"); } catch { /* нет */ } }} /> сразу показывать изменённый файл (текст построения в мастерской заменяется)
          </label>
          <label style={{ display: "block", marginTop: 2 }}>
            <input type="checkbox" checked={state!.focusMode !== false} onChange={async (e) => { await fetch("/__watch/focus?on=" + (e.target.checked ? "1" : "0")); void refresh(); }} /> выводить чертёж вперёд при сохранении в VS Code
          </label>
          {state!.files.length > 0 && (
            <div style={{ marginTop: 4, color: "#5a6b62" }}>
              Открыть: {state!.files.filter((f) => !f.name.includes("/") && !isCatalogFile(f.name) && f.name !== "модели.json" && !(/\.alg$/i.test(f.name) && state!.files.some((g) => g.name.toLowerCase() === f.name.toLowerCase().replace(/\.alg$/, ".rb")))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, allFiles ? undefined : 12).map((f) => (
                <button key={f.name} style={{ fontSize: 11, marginRight: 4 }} onClick={() => void load(f.name, true)}>{f.name.replace(/\.(alg|rb)$/i, "")}</button>
              ))}
              <button style={{ fontSize: 11, marginRight: 4 }} onClick={() => setAllFiles(!allFiles)}>{allFiles ? "свернуть" : "все файлы…"}</button>
              <button data-reload-all style={{ fontSize: 11 }} disabled={!!bulk} title="Перечитать все .rb из папки (рукава, манжеты и др. появятся в мастерской без открытия)"
                onClick={() => void loadAll(state!.files.filter((f) => !f.name.includes("/") && /\.rb$/i.test(f.name)).map((f) => f.name).sort())}>⟳ перечитать все</button>
            </div>
          )}
        </>
      )}
      {watching && missingFiles.length > 0 && p.onPrune && (
        <div style={{ marginTop: 4 }}>
          <button style={{ fontSize: 11 }} data-prune title={missingFiles.join(", ")} onClick={() => { if (window.confirm(`Убрать из списка построения, файлов которых нет в папке (${missingFiles.length}):\n\n${missingFiles.join("\n")}\n\nЭто необратимо.`)) p.onPrune?.(missingFiles); }}>
            🧹 убрать из списка то, чего нет в папке ({missingFiles.length})
          </button>
        </div>
      )}
      {bulk && <div style={{ marginTop: 4, color: "#b36b00" }}>⏳ {bulk}</div>}
      {busy && <div style={{ marginTop: 4, color: "#b36b00", fontWeight: "bold" }}>⏳ строю чертёж {busy.replace(/\.(rb|alg)$/i, "")}… (большим файлам нужно несколько секунд)</div>}
      {log.length > 0 && (
        <div style={{ marginTop: 4 }}>{log.map((l, i) => <div key={i} style={{ color: l.bad ? "#a33" : "#2d3a33" }}>{l.t} {l.text}</div>)}</div>
      )}
    </div>
  );
}
