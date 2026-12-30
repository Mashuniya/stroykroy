import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  analyzePiece,
  detectFold,
  splitNeedles,
  type Gauge,
  type PieceAnalysis,
  type PieceLike,
} from "./engine";
import { encodeMonoPng } from "./ayabPng";
import PhotoToPatternDialog, { type PhotoPatternSaveInput } from "./PhotoToPatternDialog";
import "./knitting.css";

const GAUGE_KEY = (constructionId: string) =>
  `stroykroy.knitting.gauge.${constructionId || "default"}`;
/** Прежний ключ: плотность была одна на все построения — нужен один раз, чтобы перенести значение. */
const GAUGE_KEY_LEGACY = "stroykroy.knitting.gauge.v1";
/** Ряды резинки: у резинки своя посадка по длине, ширина по-прежнему считается по глади. */
const RIB_GAUGE_KEY = (constructionId: string) =>
  `stroykroy.knitting.ribgauge.${constructionId || "default"}`;
/** Ряды круговых деталей (рога, уши): считаются по счётчику машины, он вдвое больше круговых. */
const DETAIL_GAUGE_KEY = (constructionId: string) =>
  `stroykroy.knitting.detailgauge.${constructionId || "default"}`;
/** Какие детали вяжутся резинкой: у них ряды считаются по плотности резинки. */
const RIB_DETAILS_KEY = (constructionId: string) =>
  `stroykroy.knitting.rib.${constructionId || "default"}`;
const MACHINE_KEY = (constructionId: string) =>
  `stroykroy.knitting.machine.${constructionId || "default"}`;

const FOLD_KEY = (constructionId: string) => `stroykroy.knitting.fold.${constructionId || "default"}`;
const ALL_ROWS_KEY = "stroykroy.knitting.allRows.v1";
const CHECKS_KEY = (constructionId: string) => `stroykroy.knitting.checks.${constructionId || "default"}`;
const OPS_KEY = (constructionId: string) => `stroykroy.knitting.ops.${constructionId || "default"}`;
const PARTIAL_KEY = (constructionId: string) => `stroykroy.knitting.partial.${constructionId || "default"}`;
const AYAB_KEY = (constructionId: string) => `stroykroy.knitting.ayab.${constructionId || "default"}`;
const AYAB_LIBRARY_KEY = "stroykroy.knitting.ayab.library.v1";
const AYAB_ASSIGN_KEY = (constructionId: string) =>
  `stroykroy.knitting.ayab.assign.${constructionId || "default"}`;
const AYAB_EDITOR_KEY = "stroykroy.ayab.editor";
const KNIT_PROGRESS_KEY = (constructionId: string) =>
  `stroykroy.knitting.progress.${constructionId || "default"}`;

interface KnitProgress {
  row: number;
  total: number;
  completed: boolean;
  updatedAt: number;
}

type KnitProgressMap = Record<string, KnitProgress>;

function loadKnitProgress(constructionId: string): KnitProgressMap {
  try {
    const raw = localStorage.getItem(KNIT_PROGRESS_KEY(constructionId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: KnitProgressMap = {};
    for (const [piece, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const p = value as Partial<KnitProgress>;
      if (Number(p.row) > 0) {
        out[piece] = {
          row: Math.round(Number(p.row)),
          total: Math.max(1, Math.round(Number(p.total) || 1)),
          completed: p.completed === true,
          updatedAt: Number(p.updatedAt) || Date.now(),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveKnitProgress(constructionId: string, value: KnitProgressMap): void {
  try {
    localStorage.setItem(KNIT_PROGRESS_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

interface AyabPattern {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

type AyabMap = Record<string, AyabPattern>;

interface LibraryPattern extends AyabPattern {
  id: string;
  createdAt: number;
}

type PatternLibrary = LibraryPattern[];

interface Placement {
  /** 0 — заполнить всю ширину/высоту, иначе число повторов. */
  repeatX: number;
  repeatY: number;
  centerX: boolean;
  offsetX: number;
  offsetY: number;
}

interface Assignment {
  patternId: string;
  placement: Placement;
}

type Assignments = Record<string, Assignment>;

interface AyabState {
  library: PatternLibrary;
  assignments: Assignments;
}

const DEFAULT_PLACEMENT: Placement = {
  repeatX: 0,
  repeatY: 0,
  centerX: true,
  offsetX: 0,
  offsetY: 0,
};

interface AyabSerialPort {
  open(options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: string;
    flowControl?: string;
  }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

interface AyabSerialApi {
  requestPort(): Promise<AyabSerialPort>;
}

function serialApi(): AyabSerialApi | undefined {
  if (typeof navigator === "undefined") return undefined;
  return (navigator as Navigator & { serial?: AyabSerialApi }).serial;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function slipEncode(payload: number[]): Uint8Array {
  const out: number[] = [0xc0];
  for (const byte of payload) {
    if (byte === 0xc0) out.push(0xdb, 0xdc);
    else if (byte === 0xdb) out.push(0xdb, 0xdd);
    else out.push(byte);
  }
  out.push(0xc0);
  return new Uint8Array(out);
}

function crc8(bytes: number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    let n = byte;
    for (let i = 0; i < 8; i++) {
      const f = (crc ^ n) & 1;
      crc >>= 1;
      if (f) crc ^= 0x8c;
      n >>= 1;
    }
  }
  return crc & 0xff;
}

class SlipReader {
  private buffer: number[] = [];
  private escaped = false;

  push(bytes: Uint8Array): number[][] {
    const frames: number[][] = [];
    for (const byte of bytes) {
      if (byte === 0xc0) {
        if (this.buffer.length > 0) frames.push(this.buffer);
        this.buffer = [];
        this.escaped = false;
      } else if (this.escaped) {
        this.buffer.push(byte === 0xdc ? 0xc0 : byte === 0xdd ? 0xdb : byte);
        this.escaped = false;
      } else if (byte === 0xdb) {
        this.escaped = true;
      } else {
        this.buffer.push(byte);
      }
    }
    return frames;
  }
}

type Checks = Record<string, Record<string, boolean>>;
type Op = "dec" | "bind" | "inc" | "part" | "center" | "none";
type Ops = Record<string, Record<string, Op>>;

interface TechRow {
  row: number;
  stitches: number;
  widthCm: number;
  delta: number | null;
  /** Изменение по левой/правой кромке — его и пишем в Δ, без суммы на две стороны. */
  leftDelta: number | null;
  rightDelta: number | null;
  centerStitches: number | null;
  op: Op;
  center: boolean;
}

const OP_LABEL: Record<Op, string> = {
  dec: "убавить",
  bind: "закрыть",
  inc: "прибавить",
  part: "частичное",
  center: "центр",
  none: "—",
};

/**
 * План по рядам. Прибавки накапливаются: одиночная +1 не выполняется,
 * переносится на следующий ряд и превращается в «по 1 с двух сторон».
 */
/**
 * Симметрична ли деталь по ширине: в каждом ряду середина отрезка стоит на середине
 * габарита. У симметричной детали прибавки/убавки пишем сразу на обе стороны.
 */
function isSymmetricPiece(analysis: PieceAnalysis): boolean {
  const rows = analysis.rowWidths;
  if (rows.length === 0) return false;
  const mid = (analysis.bounds.minX + analysis.bounds.maxX) / 2;
  for (const r of rows) {
    const l = r.leftCm ?? mid;
    const rr = r.rightCm ?? mid;
    if (Math.abs((l + rr) / 2 - mid) > 0.5) return false;
  }
  return true;
}

function buildTechRows(
  analysis: PieceAnalysis,
  ops: Record<string, Op>,
  partialShoulder: boolean,
  allRows: boolean,
  smoothIncreases: boolean,
  visibleOnly = true,
): TechRow[] {
  const shoulderStart =
    analysis.changes.find((c) => c.center)?.row ?? Math.floor(analysis.rows * 0.85);
  const changeByRow = new Map(analysis.changes.map((c) => [c.row, c]));
  const rows: TechRow[] = analysis.rowWidths.map((r, i) => {
    const prev = i === 0 ? null : analysis.rowWidths[i - 1];
    const delta = prev ? r.stitches - prev.stitches : null;
    const center = changeByRow.get(r.row)?.center ?? false;
    const explicit = ops[r.row];
    const op: Op =
      explicit ??
      (center
        ? "center"
        : partialShoulder && delta !== null && delta !== 0 && r.row >= shoulderStart
          ? "part"
          : defaultOp(delta, center));
    return {
      row: r.row,
      stitches: r.stitches,
      widthCm: r.widthCm,
      delta,
      leftDelta: prev ? (r.leftStitches ?? 0) - (prev.leftStitches ?? 0) : null,
      rightDelta: prev ? (r.rightStitches ?? 0) - (prev.rightStitches ?? 0) : null,
      centerStitches: changeByRow.get(r.row)?.centerStitches ?? null,
      op,
      center,
    };
  });

  // Пишем сразу по 2 ряда: операция только на чётном ряду,
  // одинаково с двух сторон. +3 значит по 3 слева и справа.
  if (smoothIncreases) {
    const original = rows.map((r) => ({ ...r }));
    let planned = rows[0]?.stitches ?? 0;
    let phaseStart = planned;
    let phaseDir = 0;
    for (let i = 0; i < rows.length; i += 2) {
      const a = rows[i];
      const b = rows[i + 1];
      const ao = original[i];
      const bo = original[i + 1];
      if (!a) break;
      const aJump = Boolean(
        ao &&
          (ao.center ||
            ao.op === "bind" ||
            ao.op === "part" ||
            Math.abs(ao.delta ?? 0) >= 8),
      );
      if (aJump && ao) {
        a.stitches = ao.stitches;
        a.delta = ao.delta;
        a.op = ao.op;
        a.leftDelta = ao.delta === null ? null : Math.round(ao.delta / 2);
        a.rightDelta = a.leftDelta;
        planned = a.stitches;
        phaseStart = planned;
        phaseDir = 0;
      } else {
        a.stitches = planned;
        a.delta = 0;
        a.leftDelta = 0;
        a.rightDelta = 0;
        a.op = "none";
      }
      if (!b) break;
      const bJump = Boolean(
        bo &&
          (bo.center ||
            bo.op === "bind" ||
            bo.op === "part" ||
            Math.abs(bo.delta ?? 0) >= 8),
      );
      if (bJump && bo) {
        b.stitches = bo.stitches;
        b.delta = bo.delta;
        b.op = bo.op;
        b.leftDelta = bo.delta === null ? null : Math.round(bo.delta / 2);
        b.rightDelta = b.leftDelta;
        planned = b.stitches;
        phaseStart = planned;
        phaseDir = 0;
        continue;
      }
      const targetEnd = b.stitches;
      const net = targetEnd - phaseStart;
      if (phaseDir === 0 && Math.abs(net) >= 2) {
        phaseDir = Math.sign(net);
      } else if (phaseDir !== 0 && Math.sign(net) !== phaseDir && Math.abs(net) >= 6) {
        phaseDir = Math.sign(net);
        phaseStart = planned;
      }
      const change = targetEnd - planned;
      let perSide = 0;
      if (phaseDir > 0 && change > 0) perSide = Math.floor(change / 2);
      else if (phaseDir < 0 && change < 0) perSide = Math.ceil(change / 2);
      b.stitches = planned + perSide * 2;
      b.delta = perSide;
      b.leftDelta = perSide;
      b.rightDelta = perSide;
      b.op = perSide > 0 ? "inc" : perSide < 0 ? "dec" : "none";
      planned = b.stitches;
    }
  }

  // На плоском участке не дёргаем ширину на 1 петлю: если план уже 152,
  // а контур 153 — оставляем 152, пока не начнётся реальное изменение.
  let heldWidth = rows[0]?.stitches ?? 0;
  for (const row of rows) {
    if (
      row.op === "none" &&
      (row.delta ?? 0) === 0 &&
      Math.abs(row.stitches - heldWidth) <= 1
    ) {
      row.stitches = heldWidth;
    } else {
      heldWidth = row.stitches;
    }
  }

  const visibleRows = smoothIncreases && visibleOnly
    ? rows.filter(
        (r) =>
          r.row % 2 === 0 ||
          r.center ||
          Math.abs(r.delta ?? 0) >= 8 ||
          r.op === "bind" ||
          r.op === "part",
      )
    : rows;
  if (allRows) return visibleRows;
  const changeRows = new Set(analysis.changes.map((c) => c.row));
  return visibleRows.filter(
    (r) => r.row === 1 || changeRows.has(r.row) || (r.delta !== null && r.delta !== 0) || r.center,
  );
}

/** Предложение по умолчанию: горловина — центр, крупное — закрыть, мелкое — убавить/прибавить. */
function defaultOp(delta: number | null, center = false): Op {
  if (center) return "center";
  if (delta === null || delta === 0) return "none";
  if (delta < 0) return Math.abs(delta) >= 8 ? "bind" : "dec";
  return "inc";
}

const DEFAULT_GAUGE: Gauge = { stsPer10: 22, rowsPer10: 30, needles: 200 };

/**
 * Плотность, подготовленная для конкретного построения по названию.
 * Подставляется только пока у построения нет своей сохранённой плотности; введённое руками важнее.
 */
const GAUGE_PRESETS: Record<string, Gauge> = {
  "Жилет-Лайту": { stsPer10: 24.6, rowsPer10: 35.3, needles: 200 },
  "Лайт-баран": { stsPer10: 24.6, rowsPer10: 35.3, needles: 200 },
  "Тори-коза": { stsPer10: 24.6, rowsPer10: 35.3, needles: 200 },
};

/** Ряды резинки: 0 — считать по плотности глади. */
interface RibGauge {
  rowsPer10: number;
}

const DEFAULT_RIB_GAUGE: RibGauge = { rowsPer10: 0 };

const RIB_GAUGE_PRESETS: Record<string, RibGauge> = {
  // Проба резинки 2×2 «через 1», осн. 5 / прист. 5: 30 рядов на 7 см.
  "Жилет-Лайту": { rowsPer10: 42.9 },
  "Лайт-баран": { rowsPer10: 42.9 },
  "Тори-коза": { rowsPer10: 42.9 },
};

interface DetailGauge {
  rowsPer10: number;
}

const DEFAULT_DETAIL_GAUGE: DetailGauge = { rowsPer10: 0 };

const DETAIL_GAUGE_PRESETS: Record<string, DetailGauge> = {
  // Верблюжья пряжа, факт владельца: 42 ряда счётчика рога = 5 см.
  "Лайт-баран": { rowsPer10: 84 },
  "Тори-коза": { rowsPer10: 84 },
};

/** Детали, которые вяжутся вкруговую и считаются по рядам счётчика. */
const CIRCULAR_DETAIL_NAMES = new Set(["Рог", "Ухо"]);

/** Детали, которые вяжутся резинкой: у них ряды берутся из плотности резинки. */
const RIB_DETAIL_PRESETS: Record<string, Record<string, boolean>> = {
  "Жилет-Лайту": { "Низ": true, "Воротник": true, "Рукав": true },
  "Лайт-баран": { "Воротник": true, "Планка": true },
  "Тори-коза": { "Воротник": true, "Планка": true },
};

interface MachineSettings {
  /** Гладь: плотность основной каретки — «5.1», «6», «7.2». */
  carriage: string;
  /** Гладь: каретка риббера KR850 (обычно не участвует). */
  ribber: string;
  /** Гладь: режим, кнопки, положение рычагов. */
  mode: string;
  /** Резинка: своя плотность основной каретки при том же числе петель. */
  ribCarriage: string;
  /** Резинка: плотность каретки риббера KR850. */
  ribRibber: string;
  /** Резинка: режим и раскладка игл. */
  ribMode: string;
}

const EMPTY_MACHINE: MachineSettings = {
  carriage: "",
  ribber: "",
  mode: "",
  ribCarriage: "",
  ribRibber: "",
  ribMode: "",
};

/** Настройки машины, подготовленные для конкретного построения. */
const MACHINE_PRESETS: Record<string, MachineSettings> = {
  "Жилет-Лайту": {
    carriage: "8",
    ribber: "",
    mode: "",
    ribCarriage: "5",
    ribRibber: "5",
    ribMode: "2×2 через 1",
  },
  "Лайт-баран": {
    carriage: "8",
    ribber: "",
    mode: "",
    ribCarriage: "5",
    ribRibber: "5",
    ribMode: "2×2 через 1",
  },
  "Тори-коза": {
    carriage: "8",
    ribber: "",
    mode: "",
    ribCarriage: "5",
    ribRibber: "5",
    ribMode: "2×2 через 1",
  },
};

function loadMachine(constructionId: string, name?: string): MachineSettings {
  const preset = (): MachineSettings => {
    const p = name ? MACHINE_PRESETS[name.trim()] : undefined;
    return p ? { ...p } : { ...EMPTY_MACHINE };
  };
  try {
    const raw = localStorage.getItem(MACHINE_KEY(constructionId));
    if (!raw) return preset();
    const p = JSON.parse(raw) as Partial<MachineSettings>;
    const str = (v: unknown): string => (typeof v === "string" ? v : "");
    const value: MachineSettings = {
      carriage: str(p.carriage),
      ribber: str(p.ribber),
      mode: str(p.mode),
      ribCarriage: str(p.ribCarriage),
      ribRibber: str(p.ribRibber),
      ribMode: str(p.ribMode),
    };
    // Всё пустое — автосохранение страницы, а не ввод человека: показываем подготовленные значения.
    if (
      !value.carriage &&
      !value.ribber &&
      !value.mode &&
      !value.ribCarriage &&
      !value.ribRibber &&
      !value.ribMode
    ) {
      return preset();
    }
    // Часть полей могла появиться позже ввода: пустые добираем из пресета, введённое руками не трогаем.
    const fallback = preset();
    const pick = (mine: string, presetValue: string): string => mine || presetValue;
    return {
      carriage: pick(value.carriage, fallback.carriage),
      ribber: pick(value.ribber, fallback.ribber),
      mode: pick(value.mode, fallback.mode),
      ribCarriage: pick(value.ribCarriage, fallback.ribCarriage),
      ribRibber: pick(value.ribRibber, fallback.ribRibber),
      ribMode: pick(value.ribMode, fallback.ribMode),
    };
  } catch {
    return preset();
  }
}

function saveMachine(constructionId: string, value: MachineSettings): void {
  try {
    localStorage.setItem(MACHINE_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

function readGauge(raw: string): Gauge {
  const p = JSON.parse(raw) as Partial<Gauge>;
  return {
    stsPer10: Number(p.stsPer10) > 0 ? Number(p.stsPer10) : DEFAULT_GAUGE.stsPer10,
    rowsPer10: Number(p.rowsPer10) > 0 ? Number(p.rowsPer10) : DEFAULT_GAUGE.rowsPer10,
    needles: Number(p.needles) > 0 ? Math.round(Number(p.needles)) : DEFAULT_GAUGE.needles,
  };
}

function loadGauge(constructionId: string, name?: string): Gauge {
  try {
    const raw = localStorage.getItem(GAUGE_KEY(constructionId));
    if (raw) {
      const saved = readGauge(raw);
      const preset = name ? GAUGE_PRESETS[name.trim()] : undefined;
      // Старая общая проба 28 × 40 без регулятора не должна перекрывать подготовленную плотность модели.
      if (preset && saved.stsPer10 === 28 && saved.rowsPer10 === 40 && saved.needles === 200) {
        localStorage.setItem(GAUGE_KEY(constructionId), JSON.stringify(preset));
        return { ...preset };
      }
      return saved;
    }
    // Пока у построения нет своей плотности — берём подготовленную для него.
    const preset = name ? GAUGE_PRESETS[name.trim()] : undefined;
    if (preset) return { ...preset };
    // Плотность, введённая до разделения ключей, была общей: при первом открытии отдаём её построению.
    const legacy = localStorage.getItem(GAUGE_KEY_LEGACY);
    if (legacy) {
      localStorage.setItem(GAUGE_KEY(constructionId), legacy);
      return readGauge(legacy);
    }
    return { ...DEFAULT_GAUGE };
  } catch {
    return { ...DEFAULT_GAUGE };
  }
}

function saveGauge(constructionId: string, value: Gauge): void {
  try {
    localStorage.setItem(GAUGE_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно — расчёт всё равно работает */
  }
}

function loadRibGauge(constructionId: string, name?: string): RibGauge {
  try {
    const raw = localStorage.getItem(RIB_GAUGE_KEY(constructionId));
    if (raw) {
      const p = JSON.parse(raw) as Partial<RibGauge>;
      const rows = Number(p.rowsPer10);
      if (rows > 0) return { rowsPer10: rows };
    }
    const preset = name ? RIB_GAUGE_PRESETS[name.trim()] : undefined;
    return preset ? { ...preset } : { ...DEFAULT_RIB_GAUGE };
  } catch {
    return { ...DEFAULT_RIB_GAUGE };
  }
}

function saveRibGauge(constructionId: string, value: RibGauge): void {
  try {
    localStorage.setItem(RIB_GAUGE_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

function loadDetailGauge(constructionId: string, name?: string): DetailGauge {
  try {
    const raw = localStorage.getItem(DETAIL_GAUGE_KEY(constructionId));
    if (raw) {
      const p = JSON.parse(raw) as Partial<DetailGauge>;
      const rows = Number(p.rowsPer10);
      if (rows > 0) return { rowsPer10: rows };
    }
    const preset = name ? DETAIL_GAUGE_PRESETS[name.trim()] : undefined;
    return preset ? { ...preset } : { ...DEFAULT_DETAIL_GAUGE };
  } catch {
    return { ...DEFAULT_DETAIL_GAUGE };
  }
}

function saveDetailGauge(constructionId: string, value: DetailGauge): void {
  try {
    localStorage.setItem(DETAIL_GAUGE_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

function loadRibDetails(constructionId: string, name?: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(RIB_DETAILS_KEY(constructionId));
    if (raw) {
      const p = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, boolean> = {};
      for (const key of Object.keys(p)) if (p[key]) out[key] = true;
      if (Object.keys(out).length > 0) return out;
    }
    const preset = name ? RIB_DETAIL_PRESETS[name.trim()] : undefined;
    return preset ? { ...preset } : {};
  } catch {
    return {};
  }
}

function saveRibDetails(constructionId: string, value: Record<string, boolean>): void {
  try {
    localStorage.setItem(RIB_DETAILS_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

/**
 * Плотность конкретной детали. Ширина всегда по глади; длину резинка и круглые
 * детали (рога, уши) считают по своей рядной плотности.
 */
function pieceGauge(
  name: string,
  gauge: Gauge,
  ribDetails: Record<string, boolean>,
  ribGauge: RibGauge,
  detailGauge: DetailGauge,
): Gauge {
  if (ribDetails[name] && ribGauge.rowsPer10 > 0) return { ...gauge, rowsPer10: ribGauge.rowsPer10 };
  if (CIRCULAR_DETAIL_NAMES.has(name) && detailGauge.rowsPer10 > 0) {
    return { ...gauge, rowsPer10: detailGauge.rowsPer10 };
  }
  return gauge;
}

/**
 * Раскладка игл для резинки «2 в работе, 1 пропущена», с краями по две иглы.
 * Ряд: (2-1) × n + 2, поэтому петель 2n + 2, а игл на фонтуре 3n + 2 = 1.5 × петли − 1.
 * Иглы нумеруются от центра: слева −1…−L, справа +1…+R, иглы 0 нет.
 */
/** Диапазон номеров игл на ленте: «с −63 по +62». У резинки игл больше, чем петель. */
function needleSpan(
  stitches: number,
  rib: boolean,
  ribLayout: { ok: boolean; left: number; right: number } | null,
  symmetric = true,
): string {
  if (rib && ribLayout?.ok) return `с −${fmt(ribLayout.left)} по +${fmt(ribLayout.right)}`;
  const sp = splitNeedles(stitches);
  // У симметричной детали обе стороны одинаковы: половины не могут отличаться на иглу.
  if (symmetric) {
    const half = Math.floor(stitches / 2);
    return `с −${fmt(half)} по +${fmt(half)}`;
  }
  return `с −${fmt(sp.left)} по +${fmt(sp.right)}`;
}

function ribLayout(stitches: number): {
  ok: boolean;
  stitches: number;
  needles: number;
  left: number;
  right: number;
  working: number;
  skips: number[];
} | null {
  const n = Math.round(stitches);
  if (!(n > 0)) return null;
  // Ряд 2-1-2-1…-2: длина 3k + 2. Резинка вяжется на тех же иглах, что и ширина детали.
  const ok = n % 3 === 2;
  const left = Math.ceil(n / 2);
  const right = n - left;
  const skips: number[] = [];
  for (let p = 1; p <= n; p++) {
    if (p % 3 !== 0) continue;
    skips.push(p <= left ? p - left - 1 : p - left);
  }
  return { ok, stitches: n, needles: n, left, right, working: n - skips.length, skips };
}

function ribLayoutText(layout: NonNullable<ReturnType<typeof ribLayout>>): string {
  if (!layout.ok) {
    return `${layout.stitches} игл — не 3k + 2, очередность 2-1-2 не ляжет (нужно 83 или 86)`;
  }
  const { left, right, needles, working, skips } = layout;
  const head = skips.slice(0, 3).join(", ");
  const tail = skips.slice(-2).join(", ");
  return (
    `иглы с −${left} по +${right} (${needles}); в работе ${working}; ` +
    `пропущены ${head} … ${tail} (всего ${skips.length}), крайние иглы в работе`
  );
}

function loadFold(constructionId: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(FOLD_KEY(constructionId));
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(p)) if (typeof v === "boolean") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function loadAllRows(): boolean {
  try {
    return localStorage.getItem(ALL_ROWS_KEY) === "1";
  } catch {
    return false;
  }
}

function loadChecks(constructionId: string): Checks {
  try {
    const raw = localStorage.getItem(CHECKS_KEY(constructionId));
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    const out: Checks = {};
    for (const [piece, rows] of Object.entries(p)) {
      if (!rows || typeof rows !== "object") continue;
      const set: Record<string, boolean> = {};
      for (const [row, on] of Object.entries(rows as Record<string, unknown>)) {
        if (on === true) set[row] = true;
      }
      out[piece] = set;
    }
    return out;
  } catch {
    return {};
  }
}

function saveChecks(constructionId: string, value: Checks): void {
  try {
    localStorage.setItem(CHECKS_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

function loadOps(constructionId: string): Ops {
  try {
    const raw = localStorage.getItem(OPS_KEY(constructionId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const allowed = new Set<Op>(["dec", "bind", "inc", "part", "center", "none"]);
    const out: Ops = {};
    for (const [piece, rows] of Object.entries(parsed)) {
      if (!rows || typeof rows !== "object") continue;
      const set: Record<string, Op> = {};
      for (const [row, op] of Object.entries(rows as Record<string, unknown>)) {
        if (typeof op === "string" && allowed.has(op as Op)) set[row] = op as Op;
      }
      out[piece] = set;
    }
    return out;
  } catch {
    return {};
  }
}

function saveOps(constructionId: string, value: Ops): void {
  try {
    localStorage.setItem(OPS_KEY(constructionId), JSON.stringify(value));
  } catch {
    /* хранилище недоступно */
  }
}

function loadPartial(constructionId: string): boolean {
  try {
    return localStorage.getItem(PARTIAL_KEY(constructionId)) === "1";
  } catch {
    return false;
  }
}

function savePartial(constructionId: string, value: boolean): void {
  try {
    localStorage.setItem(PARTIAL_KEY(constructionId), value ? "1" : "0");
  } catch {
    /* хранилище недоступно */
  }
}

function newPatternId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function normalizePlacement(value: unknown): Placement {
  const p = (value && typeof value === "object" ? value : {}) as Partial<Placement>;
  return {
    repeatX: clampNum(p.repeatX, 0, 0, 99),
    repeatY: clampNum(p.repeatY, 0, 0, 99),
    centerX: typeof p.centerX === "boolean" ? p.centerX : true,
    offsetX: clampNum(p.offsetX, 0, -500, 500),
    offsetY: clampNum(p.offsetY, 0, -500, 500),
  };
}

function loadLibrary(): PatternLibrary {
  try {
    const raw = localStorage.getItem(AYAB_LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: PatternLibrary = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const p = item as Partial<LibraryPattern>;
      if (
        typeof p.id === "string" &&
        typeof p.dataUrl === "string" &&
        Number(p.width) > 0 &&
        Number(p.height) > 0
      ) {
        out.push({
          id: p.id,
          dataUrl: p.dataUrl,
          width: Number(p.width),
          height: Number(p.height),
          name: typeof p.name === "string" ? p.name : "рисунок",
          createdAt: Number(p.createdAt) || Date.now(),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveLibrary(value: PatternLibrary): boolean {
  try {
    localStorage.setItem(AYAB_LIBRARY_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function loadAssignments(constructionId: string): Assignments {
  try {
    const raw = localStorage.getItem(AYAB_ASSIGN_KEY(constructionId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Assignments = {};
    for (const [piece, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const a = value as Partial<Assignment>;
      if (typeof a.patternId !== "string" || !a.patternId) continue;
      out[piece] = { patternId: a.patternId, placement: normalizePlacement(a.placement) };
    }
    return out;
  } catch {
    return {};
  }
}

function saveAssignments(constructionId: string, value: Assignments): boolean {
  try {
    localStorage.setItem(AYAB_ASSIGN_KEY(constructionId), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function loadLegacyAyab(constructionId: string): AyabMap {
  try {
    const raw = localStorage.getItem(AYAB_KEY(constructionId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: AyabMap = {};
    for (const [piece, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const p = value as Partial<AyabPattern>;
      if (typeof p.dataUrl === "string" && Number(p.width) > 0 && Number(p.height) > 0) {
        out[piece] = {
          dataUrl: p.dataUrl,
          width: Number(p.width),
          height: Number(p.height),
          name: typeof p.name === "string" ? p.name : "рисунок.png",
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function loadAyabState(constructionId: string): AyabState {
  const library = loadLibrary();
  const assignments = loadAssignments(constructionId);
  const legacy = loadLegacyAyab(constructionId);
  let changed = false;

  for (const [piece, old] of Object.entries(legacy)) {
    const current = assignments[piece];
    if (current && library.some((p) => p.id === current.patternId)) continue;
    const created: LibraryPattern = {
      ...old,
      id: newPatternId(),
      name: old.name.replace(/\.png$/i, "") || piece,
      createdAt: Date.now(),
    };
    library.push(created);
    assignments[piece] = { patternId: created.id, placement: { ...DEFAULT_PLACEMENT } };
    changed = true;
  }

  for (const [piece, assignment] of Object.entries(assignments)) {
    if (!library.some((p) => p.id === assignment.patternId)) {
      delete assignments[piece];
      changed = true;
    }
  }

  if (changed) {
    const librarySaved = saveLibrary(library);
    const assignmentsSaved = saveAssignments(constructionId, assignments);
    if (librarySaved && assignmentsSaved) {
      try {
        localStorage.removeItem(AYAB_KEY(constructionId));
      } catch {
        /* хранилище недоступно */
      }
    }
  } else {
    try {
      localStorage.removeItem(AYAB_KEY(constructionId));
    } catch {
      /* хранилище недоступно */
    }
  }
  return { library, assignments };
}

function num(v: string): number {
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

function fmt(n: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(n);
}

function signed(n: number): string {
  return n > 0 ? `+${fmt(n)}` : `−${fmt(Math.abs(n))}`;
}

/** Одна и та же прибавка с двух сторон: +3 значит по 3 слева и справа. */
function perSideText(n: number | null): string {
  return n === null || n === 0 ? "—" : signed(n);
}

/** Компактная Δ для печати: колонка узкая, строки не должны переноситься. */
function edgeDeltaShort(
  left: number | null,
  right: number | null,
  center: boolean,
  centerStitches: number | null,
  total: number | null,
  symmetric = true,
): string {
  if (center) {
    const n = centerStitches ?? (total === null ? 0 : Math.abs(total));
    return n ? `центр ${fmt(n)}` : "—";
  }
  if (symmetric && total) {
    if (Math.abs(total) === 1) return signed(total);
    return `по ${fmt(Math.max(1, Math.round(Math.abs(total) / 2)))}`;
  }
  const l = left ?? 0;
  const r = right ?? 0;
  if (!l && !r) return total ? signed(total) : "—";
  if (l && r) return l === r ? `по ${fmt(Math.abs(l))}` : `${signed(l)} л, ${signed(r)} п`;
  return l ? `${signed(l)} лев` : `${signed(r)} спр`;
}
function edgeDeltaText(
  left: number | null,
  right: number | null,
  center: boolean,
  centerStitches: number | null,
  total: number | null,
  symmetric = true,
): string {
  if (center) {
    const n = centerStitches ?? (total === null ? 0 : Math.abs(total));
    return n ? `центр ${fmt(n)}` : "—";
  }
  if (symmetric && total) {
    if (Math.abs(total) === 1) return signed(total);
    return `по ${fmt(Math.max(1, Math.round(Math.abs(total) / 2)))}`;
  }
  const l = left ?? 0;
  const r = right ?? 0;
  if (!l && !r) return total ? signed(total) : "—";
  if (l && r) {
    return l === r
      ? `${signed(l)} по обеим`
      : `${signed(l)} слева, ${signed(r)} справа`;
  }
  return l ? `${signed(l)} слева` : `${signed(r)} справа`;
}

function cm(n: number): string {
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(n)} см`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read error"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image error"));
    image.src = src;
  });
}

function filePart(text: string): string {
  return text.replace(/[^\wА-Яа-яЁё.-]+/g, "_").slice(0, 60);
}

export interface KnittingTabProps {
  pieces: PieceLike[];
  title: string;
  constructionId: string;
  /** Текст построения — зарезервировано для будущих привязок к выкройке. */
  script?: string;
}

export default function KnittingTab({ pieces, title, constructionId }: KnittingTabProps) {
  const [gauge, setGauge] = useState<Gauge>(() => loadGauge(constructionId, title));
  const [machine, setMachine] = useState<MachineSettings>(() => loadMachine(constructionId, title));
  const [ribGauge, setRibGauge] = useState<RibGauge>(() => loadRibGauge(constructionId, title));
  const [detailGauge, setDetailGauge] = useState<DetailGauge>(() =>
    loadDetailGauge(constructionId, title),
  );
  const [ribDetails, setRibDetails] = useState<Record<string, boolean>>(() =>
    loadRibDetails(constructionId, title),
  );
  const [fineGrid, setFineGrid] = useState(true);
  const [selected, setSelected] = useState(0);
  const [foldMap, setFoldMap] = useState<Record<string, boolean>>(() => loadFold(constructionId));
  const [full, setFull] = useState(false);
  const [allRows, setAllRows] = useState<boolean>(loadAllRows);
  const [checks, setChecks] = useState<Checks>(() => loadChecks(constructionId));
  const [ops, setOps] = useState<Ops>(() => loadOps(constructionId));
  const [partialShoulder, setPartialShoulder] = useState<boolean>(() => loadPartial(constructionId));
  const [ayabState, setAyabState] = useState<AyabState>(() => loadAyabState(constructionId));
  const { library, assignments } = ayabState;
  const [showAyab, setShowAyab] = useState(true);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [ayabError, setAyabError] = useState<string | null>(null);
  const [ayabConn, setAyabConn] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [ayabVersion, setAyabVersion] = useState<string | null>(null);
  const [ayabConnError, setAyabConnError] = useState<string | null>(null);
  const [ayabInit, setAyabInit] = useState<"idle" | "sending" | "ok" | "error">("idle");
  const [ayabInitError, setAyabInitError] = useState<string | null>(null);
  const [ayabTest, setAyabTest] = useState<
    "idle" | "preparing" | "armed" | "waiting" | "sent" | "done" | "error"
  >("idle");
  const [ayabTestMessage, setAyabTestMessage] = useState<string | null>(null);
  const [testConfirmed, setTestConfirmed] = useState(false);
  const [fullSendConfirmed, setFullSendConfirmed] = useState(false);
  const [fullStartRow, setFullStartRow] = useState(1);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [testNeedleCount, setTestNeedleCount] = useState(40);
  const [testStartNeedle, setTestStartNeedle] = useState(-20);
  const [testRowCount, setTestRowCount] = useState(5);
  const [printScope, setPrintScope] = useState<"one" | "all">("one");
  const ayabInput = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(true);
  const ayabPortRef = useRef<AyabSerialPort | null>(null);
  const ayabReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const ayabWriterRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const ayabInfoRef = useRef(false);
  const ayabInitRef = useRef(false);
  const ayabTestLinesRef = useRef<Uint8Array[]>([]);
  const ayabTestStartRef = useRef(0);
  const ayabTestStopRef = useRef(199);
  const ayabJobModeRef = useRef<"test" | "full">("test");
  const ayabJobStartRowRef = useRef(0);
  const ayabJobTotalRowsRef = useRef(0);
  const ayabJobPieceRef = useRef("");
  const ayabTestActiveRef = useRef(false);
  const ayabTestStartedRef = useRef(false);
  const ayabTestArmedRef = useRef(false);
  const ayabReadyRef = useRef(false);
  const ayabBeepPendingRef = useRef(false);
  const ayabTestTimerRef = useRef<number | null>(null);
  const ayabStartFallbackRef = useRef<number | null>(null);
  const ayabClosingRef = useRef(false);
  const serialSupported = typeof navigator !== "undefined" && Boolean(serialApi());
  const ayabConnLabel =
    ayabConn === "connected"
      ? "порт открыт"
      : ayabConn === "connecting"
        ? "подключаю"
        : ayabConn === "error"
          ? "ошибка"
          : "не подключено";

  function commitAyab(nextLibrary: PatternLibrary, nextAssignments: Assignments): boolean {
    if (!saveLibrary(nextLibrary)) {
      setAyabError("Библиотека рисунков не помещается в локальное хранилище.");
      return false;
    }
    if (!saveAssignments(constructionId, nextAssignments)) {
      setAyabError("Не удалось сохранить рисунок за деталью.");
      return false;
    }
    setAyabState({ library: nextLibrary, assignments: nextAssignments });
    return true;
  }

  function clearAyabTestTimer() {
    if (ayabTestTimerRef.current !== null) {
      window.clearTimeout(ayabTestTimerRef.current);
      ayabTestTimerRef.current = null;
    }
    if (ayabStartFallbackRef.current !== null) {
      window.clearTimeout(ayabStartFallbackRef.current);
      ayabStartFallbackRef.current = null;
    }
  }

  function ensureBeep(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new Ctor();
    }
    if (audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }

  function playDoneBeep() {
    if (!soundEnabledRef.current) return;
    const ctx = ensureBeep();
    if (!ctx) return;
    for (const offset of [0, 0.2]) {
      const at = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.5, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.14);
    }
  }

  function saveRowProgress(row: number, completed: boolean) {
    const piece = ayabJobPieceRef.current;
    if (!piece) return;
    const progress = loadKnitProgress(constructionId);
    progress[piece] = {
      row,
      total: Math.max(row, ayabJobTotalRowsRef.current),
      completed,
      updatedAt: Date.now(),
    };
    saveKnitProgress(constructionId, progress);
  }

  function handleAyabFrame(frame: number[]) {
    if (!frame.length) return;
    if (frame[0] === 0x84) {
      const ready = frame[1] === 0;
      ayabReadyRef.current = ready;
      if (
        ready &&
        ayabTestArmedRef.current &&
        ayabTestActiveRef.current &&
        !ayabTestStartedRef.current
      ) {
        ayabTestArmedRef.current = false;
        void sendAyabStart();
      }
      return;
    }
    if (frame[0] === 0xc5) {
      ayabInitRef.current = true;
      const success = frame[1] ?? 1;
      if (success === 0) {
        setAyabInit("ok");
        setAyabInitError(null);
      } else {
        setAyabInit("error");
        setAyabInitError(`AYAB вернул ошибку инициализации: ${success}.`);
      }
      return;
    }
    if (frame[0] === 0xc1) {
      if (!ayabTestActiveRef.current) return;
      const success = frame[1] ?? 1;
      if (success === 0) {
        ayabTestStartedRef.current = true;
        ayabReadyRef.current = true;
        setAyabTestMessage(
          "AYAB принял старт. Проведите каретку слева направо — иглы отберутся по рисунку.",
        );
      } else if (success === 0xef) {
        ayabReadyRef.current = false;
        armAyabTest(
          "AYAB ещё не готов: проведите каретку через датчик с той стороны, где она стоит. Старт повторится сам, возвращаться к ноутбуку не нужно.",
        );
      } else {
        ayabTestActiveRef.current = false;
        ayabTestStartedRef.current = false;
        ayabTestArmedRef.current = false;
        setAyabTest("error");
        setAyabTestMessage(
          `AYAB не принял старт (код ${success}). Проведите каретку влево до щелчка и повторите.`,
        );
      }
      return;
    }
    if (frame[0] === 0x82) {
      if (ayabTestActiveRef.current && ayabTestStartedRef.current) {
        void sendAyabTestLine(frame[1] ?? 0);
      }
      return;
    }
    if (frame[0] === 0xcc) {
      clearAyabTestTimer();
      if (ayabBeepPendingRef.current) {
        ayabBeepPendingRef.current = false;
        playDoneBeep();
      }
      if (ayabTestActiveRef.current) {
        ayabTestActiveRef.current = false;
        setAyabTest("done");
        setAyabTestMessage("AYAB завершил тестовую операцию.");
      }
      return;
    }
    if (frame[0] !== 0xc3) return;
    const api = frame[1] ?? 0;
    const major = frame[2] ?? 0;
    const minor = frame[3] ?? 0;
    const patch = frame[4] ?? 0;
    let suffix = "";
    for (let i = 5; i < frame.length && i < 22; i++) {
      if (frame[i] === 0) break;
      suffix += String.fromCharCode(frame[i]);
    }
    const version = `${major}.${minor}.${patch}`;
    ayabInfoRef.current = true;
    setAyabVersion(
      `API ${api} · прошивка ${version}${suffix && suffix !== version ? ` · ${suffix}` : ""}`,
    );
    setAyabConn("connected");
    setAyabConnError(null);
  }

  async function readAyabLoop(reader: ReadableStreamDefaultReader<Uint8Array>) {
    const decoder = new SlipReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          for (const frame of decoder.push(value)) handleAyabFrame(frame);
        }
      }
      if (!ayabClosingRef.current) {
        setAyabConn("error");
        setAyabConnError("Связь с AYAB закрыта. Подключите порт заново.");
      }
    } catch (error) {
      if (!ayabClosingRef.current) {
        setAyabConn("error");
        setAyabConnError(
          error instanceof Error ? error.message : "Ошибка чтения с AYAB.",
        );
      }
    }
  }

  async function initAyab() {
    const writer = ayabWriterRef.current;
    if (!writer) {
      setAyabInit("error");
      setAyabInitError("Сначала подключите AYAB.");
      return;
    }
    setAyabInit("sending");
    setAyabInitError(null);
    ayabInitRef.current = false;
    const data = [0x05, 0x00]; // reqInit: KH-910 / KH-950
    data.push(crc8(data));
    try {
      await writer.write(slipEncode(data));
    } catch (error) {
      setAyabInit("error");
      setAyabInitError(
        error instanceof Error ? error.message : "Не удалось отправить инициализацию.",
      );
      return;
    }
    for (let i = 0; i < 15; i++) {
      await delay(100);
      if (ayabInitRef.current) return;
    }
    setAyabInit("error");
    setAyabInitError("AYAB не подтвердил инициализацию KH910.");
  }

  function armAyabTest(message: string) {
    ayabTestActiveRef.current = true;
    ayabTestStartedRef.current = false;
    ayabTestArmedRef.current = true;
    setAyabTest("armed");
    setAyabTestMessage(message);
    if (ayabStartFallbackRef.current !== null) {
      window.clearTimeout(ayabStartFallbackRef.current);
    }
    ayabStartFallbackRef.current = window.setTimeout(() => {
      ayabStartFallbackRef.current = null;
      if (
        ayabTestArmedRef.current &&
        ayabTestActiveRef.current &&
        !ayabTestStartedRef.current
      ) {
        void sendAyabStart();
      }
    }, 2000);
  }

  async function sendAyabStart(): Promise<boolean> {
    clearAyabTestTimer();
    const writer = ayabWriterRef.current;
    if (!writer) {
      ayabTestActiveRef.current = false;
      setAyabTest("error");
      setAyabTestMessage("Нет открытого порта AYAB.");
      return false;
    }
    const start = [
      0x01,
      Math.min(198, ayabTestStartRef.current),
      Math.min(199, Math.max(ayabTestStartRef.current + 1, ayabTestStopRef.current)),
      soundEnabledRef.current ? 2 : 0,
    ];
    start.push(crc8(start));
    ayabTestArmedRef.current = false;
    try {
      await writer.write(slipEncode(start));
      setAyabTest("waiting");
      return true;
    } catch (error) {
      ayabTestActiveRef.current = false;
      setAyabTest("error");
      setAyabTestMessage(
        error instanceof Error ? error.message : "Не удалось отправить старт.",
      );
      return false;
    }
  }

  async function startAyabTest() {
    if (!sel || !pattern) {
      setAyabTest("error");
      setAyabTestMessage("Сначала назначьте рисунок выбранной детали.");
      return;
    }
    if (ayabConn !== "connected" || ayabInit !== "ok") {
      setAyabTest("error");
      setAyabTestMessage("Сначала подключите AYAB и инициализируйте KH910.");
      return;
    }
    if (!testConfirmed) {
      setAyabTest("error");
      setAyabTestMessage("Подтвердите: каретка слева, пряжи нет.");
      return;
    }
    const writer = ayabWriterRef.current;
    if (!writer) {
      setAyabTest("error");
      setAyabTestMessage("Нет открытого порта AYAB.");
      return;
    }

    setAyabTest("preparing");
    setAyabTestMessage(null);
    clearAyabTestTimer();
    if (soundEnabledRef.current) ensureBeep();
    try {
      const image = await loadImage(pattern.dataUrl);
      const patCanvas = document.createElement("canvas");
      patCanvas.width = pattern.width;
      patCanvas.height = pattern.height;
      const patCtx = patCanvas.getContext("2d");
      if (!patCtx) throw new Error("Браузер не дал canvas для рисунка.");
      patCtx.imageSmoothingEnabled = false;
      patCtx.drawImage(image, 0, 0, pattern.width, pattern.height);
      const pixels = patCtx.getImageData(0, 0, pattern.width, pattern.height).data;

      const isBlack = (x: number, y: number): boolean => {
        const i = (y * pattern.width + x) * 4;
        const alpha = pixels[i + 3];
        const lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        return alpha >= 128 && lum < 128;
      };

      let testRow = 0;
      let rowBlack = -1;
      for (let y = 0; y < pattern.height; y++) {
        let count = 0;
        for (let x = 0; x < pattern.width; x++) if (isBlack(x, y)) count++;
        if (count > rowBlack) {
          rowBlack = count;
          testRow = y;
        }
      }
      if (rowBlack <= 0) {
        throw new Error("В рисунке нет чёрных клеток — отбирать нечего.");
      }

      const testWidth = Math.min(200, Math.max(2, testNeedleCount));
      const testRows = Math.min(50, Math.max(1, testRowCount));
      // Машинная нумерация: 0 — центр, минус — левее, плюс — правее.
      const machineStart = Math.min(
        Math.max(testStartNeedle, -100),
        99 - (testWidth - 1),
      );
      const startNeedle = 100 + machineStart; // AYAB: 0..199 слева направо
      const stopNeedle = startNeedle + testWidth - 1;
      ayabTestStartRef.current = startNeedle;
      ayabTestStopRef.current = stopNeedle;
      const blockWidth =
        placement.repeatX > 0 ? pattern.width * placement.repeatX : testWidth;
      const blockX =
        placement.repeatX > 0
          ? (placement.centerX ? Math.round((testWidth - blockWidth) / 2) : 0) +
            placement.offsetX
          : 0;

      const lines: Uint8Array[] = [];
      let selected = 0;
      for (let i = 0; i < testRows; i++) {
        const row = (testRow + i) % pattern.height;
        const needles = new Uint8Array(200);
        for (let needle = 0; needle < testWidth; needle++) {
          if (needle < blockX || needle >= blockX + blockWidth) continue;
          const local =
            ((needle - blockX) % pattern.width + pattern.width) % pattern.width;
          if (isBlack(local, row)) {
            needles[startNeedle + needle] = 1;
            selected++;
          }
        }
        lines.push(needles);
      }
      if (selected === 0) {
        throw new Error(
          "В этих рядах рисунка нет игл в пределах детали — проверьте повторы и смещение.",
        );
      }

      ayabTestLinesRef.current = lines;
      ayabJobModeRef.current = "test";
      ayabJobStartRowRef.current = 0;
      ayabJobTotalRowsRef.current = lines.length;
      ayabJobPieceRef.current = sel.name;
      ayabTestActiveRef.current = true;
      ayabTestStartedRef.current = false;
      ayabTestArmedRef.current = false;
      ayabBeepPendingRef.current = false;

      const rowMessage =
        `Иглы машины ${machineStart}…${machineStart + testWidth - 1} ` +
        `(AYAB ${startNeedle}…${startNeedle + testWidth - 1}), ряд рисунка ${testRow + 1}, ` +
        `рядов: ${testRows}, отборов: ${selected}.`;
      if (ayabReadyRef.current) {
        if (!(await sendAyabStart())) return;
        setAyabTestMessage(`${rowMessage} Старт отправлен, жду подтверждения AYAB…`);
      } else {
        armAyabTest(
          `${rowMessage} Проведите каретку вправо через левый датчик — старт уйдёт сам, как только AYAB будет готов.`,
        );
      }
    } catch (error) {
      ayabTestActiveRef.current = false;
      setAyabTest("error");
      setAyabTestMessage(
        error instanceof Error ? error.message : "Не удалось подготовить тест.",
      );
    }
  }

  async function startAyabFull() {
    if (!sel || !pattern) {
      setAyabTest("error");
      setAyabTestMessage("Сначала назначьте рисунок выбранной детали.");
      return;
    }
    if (ayabConn !== "connected" || ayabInit !== "ok") {
      setAyabTest("error");
      setAyabTestMessage("Сначала подключите AYAB и инициализируйте KH910.");
      return;
    }
    if (!fullSendConfirmed) {
      setAyabTest("error");
      setAyabTestMessage("Подтвердите: пряжа заправлена, каретка слева.");
      return;
    }
    if (ayabTestActiveRef.current) {
      setAyabTest("error");
      setAyabTestMessage("Сначала остановите текущий тест.");
      return;
    }

    setAyabTest("preparing");
    setAyabTestMessage(null);
    setFullSendConfirmed(false);
    clearAyabTestTimer();
    if (soundEnabledRef.current) ensureBeep();
    try {
      const width = Math.min(200, Math.max(1, Math.round(sel.maxStitches)));
      if (width < 2) throw new Error("Слишком узкая деталь.");
      const totalRows = Math.max(1, sel.rows);
      const startRowIndex = Math.min(Math.max(0, fullStartRow - 1), totalRows - 1);
      const startNeedle = Math.max(0, Math.min(200 - width, 100 - Math.floor(width / 2)));
      const stopNeedle = startNeedle + width - 1;

      const image = await loadImage(pattern.dataUrl);
      const patCanvas = document.createElement("canvas");
      patCanvas.width = pattern.width;
      patCanvas.height = pattern.height;
      const patCtx = patCanvas.getContext("2d");
      if (!patCtx) throw new Error("Браузер не дал canvas для рисунка.");
      patCtx.imageSmoothingEnabled = false;
      patCtx.drawImage(image, 0, 0, pattern.width, pattern.height);
      const pixels = patCtx.getImageData(0, 0, pattern.width, pattern.height).data;
      const isBlack = (x: number, y: number): boolean => {
        const i = (y * pattern.width + x) * 4;
        const alpha = pixels[i + 3];
        const lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
        return alpha >= 128 && lum < 128;
      };

      const blockWidth =
        placement.repeatX > 0 ? pattern.width * placement.repeatX : width;
      const blockX =
        placement.repeatX > 0
          ? (placement.centerX ? Math.round((width - blockWidth) / 2) : 0) +
            placement.offsetX
          : 0;
      const blockHeight =
        placement.repeatY > 0 ? pattern.height * placement.repeatY : totalRows;
      const blockY =
        placement.repeatY > 0 ? totalRows - blockHeight - placement.offsetY : 0;

      const lines: Uint8Array[] = [];
      let selected = 0;
      for (let row = startRowIndex; row < totalRows; row++) {
        const needles = new Uint8Array(200);
        if (placement.repeatY > 0 && (row < blockY || row >= blockY + blockHeight)) {
          lines.push(needles);
          continue;
        }
        const patternY =
          placement.repeatY > 0
            ? (row - blockY) % pattern.height
            : row % pattern.height;
        for (let needle = 0; needle < width; needle++) {
          if (needle < blockX || needle >= blockX + blockWidth) continue;
          const local =
            ((needle - blockX) % pattern.width + pattern.width) % pattern.width;
          if (isBlack(local, patternY)) {
            needles[startNeedle + needle] = 1;
            selected++;
          }
        }
        lines.push(needles);
      }
      if (selected === 0) {
        throw new Error("В рисунке нет игл для этой детали — проверьте повторы и смещение.");
      }

      const progress = loadKnitProgress(constructionId);
      progress[sel.name] = {
        row: startRowIndex + 1,
        total: totalRows,
        completed: false,
        updatedAt: Date.now(),
      };
      saveKnitProgress(constructionId, progress);

      ayabTestLinesRef.current = lines;
      ayabJobModeRef.current = "full";
      ayabJobStartRowRef.current = startRowIndex;
      ayabJobTotalRowsRef.current = totalRows;
      ayabJobPieceRef.current = sel.name;
      ayabTestStartRef.current = startNeedle;
      ayabTestStopRef.current = stopNeedle;
      ayabTestActiveRef.current = true;
      ayabTestStartedRef.current = false;
      ayabTestArmedRef.current = false;
      ayabBeepPendingRef.current = false;

      const machineStart = startNeedle - 100;
      const message =
        `Деталь: ряды ${startRowIndex + 1}…${totalRows} (${lines.length} из ${totalRows}), ` +
        `${width} игл (машина ${machineStart}…${machineStart + width - 1}), отборов: ${selected}.`;
      if (ayabReadyRef.current) {
        if (!(await sendAyabStart())) return;
        setAyabTestMessage(`${message} Старт отправлен.`);
      } else {
        armAyabTest(
          `${message} Проведите каретку через датчик с той стороны, где она стоит — вязание начнётся автоматически.`,
        );
      }
    } catch (error) {
      ayabTestActiveRef.current = false;
      setAyabTest("error");
      setAyabTestMessage(
        error instanceof Error ? error.message : "Не удалось подготовить деталь.",
      );
    }
  }

  async function sendAyabTestLine(line: number) {
    const writer = ayabWriterRef.current;
    const lines = ayabTestLinesRef.current;
    if (!writer || line < 0 || line >= lines.length) return;
    const needles = lines[line];
    const last = line === lines.length - 1;
    const isFull = ayabJobModeRef.current === "full";
    const absoluteRow = ayabJobStartRowRef.current + line + 1;
    const total = ayabJobTotalRowsRef.current || lines.length;

    const data = [0x42, line & 0xff, 0, last ? 1 : 0]; // line, color, flags
    const lineBytes = new Array<number>(25).fill(0);
    for (let needle = 0; needle < 200; needle++) {
      if (needles[needle]) lineBytes[needle >> 3] |= 1 << (needle & 7);
    }
    data.push(...lineBytes);
    data.push(crc8(data));

    try {
      await writer.write(slipEncode(data));
      if (!last) {
        if (isFull) {
          saveRowProgress(absoluteRow, false);
          setAyabTestMessage(
            `Ряд ${absoluteRow} из ${total} передан. Ведите каретку дальше — следующий ряд подхватится сам.`,
          );
        } else {
          setAyabTestMessage(
            `Ряд ${line + 1} из ${lines.length} передан. Ведите каретку дальше — следующий ряд подхватится сам.`,
          );
        }
        return;
      }

      ayabBeepPendingRef.current = true;
      setAyabTest("sent");
      if (isFull) {
        saveRowProgress(absoluteRow, true);
        setAyabTestMessage(
          `Последний ряд ${absoluteRow} из ${total} передан. Доведите каретку — в конце будет два сигнала.`,
        );
      } else {
        setAyabTestMessage(
          `Последний ряд (${line + 1} из ${lines.length}) передан. Доведите каретку — в конце будет два сигнала.`,
        );
      }
      clearAyabTestTimer();
      ayabTestTimerRef.current = window.setTimeout(() => {
        ayabTestTimerRef.current = null;
        if (ayabBeepPendingRef.current) {
          ayabBeepPendingRef.current = false;
          playDoneBeep();
        }
        if (ayabTestActiveRef.current) {
          ayabTestActiveRef.current = false;
          setAyabTest("done");
          setAyabTestMessage(isFull ? "Вязание детали завершено." : "Тест завершён.");
        }
      }, 4000);
    } catch (error) {
      ayabTestActiveRef.current = false;
      setAyabTest("error");
      setAyabTestMessage(
        error instanceof Error ? error.message : "Ошибка отправки строки.",
      );
    }
  }

  async function stopAyabTest() {
    ayabTestActiveRef.current = false;
    ayabTestStartedRef.current = false;
    ayabTestArmedRef.current = false;
    ayabReadyRef.current = false;
    ayabBeepPendingRef.current = false;
    clearAyabTestTimer();
    const writer = ayabWriterRef.current;
    if (writer) {
      try {
        await writer.write(slipEncode([0x0c]));
      } catch {
        /* порт уже закрыт */
      }
    }
    setAyabTest("idle");
    setAyabTestMessage("Тест остановлен.");
  }

  async function requestAyabInfo() {
    const writer = ayabWriterRef.current;
    if (!writer) {
      setAyabConnError("Сначала подключите AYAB.");
      return;
    }
    ayabInfoRef.current = false;
    setAyabConnError(null);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!ayabWriterRef.current || ayabClosingRef.current) return;
      await writer.write(slipEncode([0x03]));
      await delay(450);
      if (ayabInfoRef.current) return;
    }
    setAyabConnError(
      "Порт открыт, но AYAB не ответил на запрос версии. Проверьте прошивку (нужна 1.0.0 / API v6) и кабель.",
    );
  }

  async function connectAyab() {
    const serial = serialApi();
    if (!serial) {
      setAyabConn("error");
      setAyabConnError("Web Serial не поддерживается. Откройте студию в Chrome или Edge.");
      return;
    }
    setAyabConn("connecting");
    setAyabConnError(null);
    setAyabVersion(null);
    setAyabInit("idle");
    setAyabInitError(null);
    setAyabTest("idle");
    setAyabTestMessage(null);
    setTestConfirmed(false);
    setFullSendConfirmed(false);
    ayabTestActiveRef.current = false;
    ayabTestLinesRef.current = [];
    ayabTestStartedRef.current = false;
    ayabTestArmedRef.current = false;
    ayabReadyRef.current = false;
    ayabBeepPendingRef.current = false;
    try {
      const port = await serial.requestPort();
      await port.open({
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "none",
      });
      if (!port.readable || !port.writable) {
        throw new Error("Порт не поддерживает чтение или запись.");
      }
      ayabPortRef.current = port;
      ayabClosingRef.current = false;
      const reader = port.readable.getReader();
      const writer = port.writable.getWriter();
      ayabReaderRef.current = reader;
      ayabWriterRef.current = writer;
      setAyabConn("connected");
      void readAyabLoop(reader);
      await delay(200);
      await requestAyabInfo();
    } catch (error) {
      await disconnectAyab(true);
      const message =
        error instanceof DOMException && error.name === "NotFoundError"
          ? "Порт не выбран."
          : error instanceof Error
            ? error.message
            : "Не удалось открыть порт AYAB.";
      setAyabConn("error");
      setAyabConnError(message);
    }
  }

  async function disconnectAyab(silent = false) {
    ayabClosingRef.current = true;
    clearAyabTestTimer();
    const reader = ayabReaderRef.current;
    const writer = ayabWriterRef.current;
    const port = ayabPortRef.current;
    ayabReaderRef.current = null;
    ayabWriterRef.current = null;
    ayabPortRef.current = null;
    ayabInfoRef.current = false;
    ayabInitRef.current = false;
    ayabTestActiveRef.current = false;
    ayabTestLinesRef.current = [];
    ayabTestStartedRef.current = false;
    ayabTestArmedRef.current = false;
    ayabReadyRef.current = false;
    ayabBeepPendingRef.current = false;
    try {
      await reader?.cancel();
    } catch {
      /* уже закрыт */
    }
    try {
      reader?.releaseLock();
    } catch {
      /* уже освобождён */
    }
    try {
      writer?.releaseLock();
    } catch {
      /* уже освобождён */
    }
    try {
      await port?.close();
    } catch {
      /* уже закрыт */
    }
    if (!silent) {
      setAyabConn("idle");
      setAyabVersion(null);
      setAyabConnError(null);
      setAyabInit("idle");
      setAyabInitError(null);
      setAyabTest("idle");
      setAyabTestMessage(null);
      setTestConfirmed(false);
      setFullSendConfirmed(false);
    }
  }

  useEffect(() => {
    return () => {
      ayabClosingRef.current = true;
      ayabTestActiveRef.current = false;
      ayabTestStartedRef.current = false;
      ayabTestArmedRef.current = false;
      ayabReadyRef.current = false;
      ayabBeepPendingRef.current = false;
      clearAyabTestTimer();
      const reader = ayabReaderRef.current;
      const writer = ayabWriterRef.current;
      const port = ayabPortRef.current;
      void reader?.cancel();
      try {
        reader?.releaseLock();
      } catch {
        /* уже освобождён */
      }
      try {
        writer?.releaseLock();
      } catch {
        /* уже освобождён */
      }
      void port?.close();
    };
  }, []);

  useEffect(() => {
    saveGauge(constructionId, gauge);
  }, [gauge, constructionId]);

  useEffect(() => {
    saveRibGauge(constructionId, ribGauge);
  }, [ribGauge, constructionId]);

  useEffect(() => {
    saveDetailGauge(constructionId, detailGauge);
  }, [detailGauge, constructionId]);

  useEffect(() => {
    saveRibDetails(constructionId, ribDetails);
  }, [ribDetails, constructionId]);

  useEffect(() => {
    saveMachine(constructionId, machine);
  }, [machine, constructionId]);

  useEffect(() => {
    setSelected(0);
    setFoldMap(loadFold(constructionId));
    setChecks(loadChecks(constructionId));
    setOps(loadOps(constructionId));
    setPartialShoulder(loadPartial(constructionId));
    setAyabState(loadAyabState(constructionId));
    setMachine(loadMachine(constructionId, title));
    setGauge(loadGauge(constructionId, title));
    setRibGauge(loadRibGauge(constructionId, title));
    setDetailGauge(loadDetailGauge(constructionId, title));
    setRibDetails(loadRibDetails(constructionId, title));
    setAyabError(null);
    setPhotoOpen(false);
  }, [constructionId, title]);

  useEffect(() => {
    try {
      localStorage.setItem(ALL_ROWS_KEY, allRows ? "1" : "0");
    } catch {
      /* хранилище недоступно */
    }
  }, [allRows]);

  useEffect(() => {
    if (selected >= pieces.length && pieces.length > 0) setSelected(0);
  }, [pieces.length, selected]);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  const analyses = useMemo(() => {
    if (!(gauge.stsPer10 > 0) || !(gauge.rowsPer10 > 0)) return [];
    return pieces.map((p) => {
      // У резинки и круглых деталей (рога, уши) рядная плотность своя; ширина по-прежнему по глади.
      const g = pieceGauge(p.name, gauge, ribDetails, ribGauge, detailGauge);
      return analyzePiece(p, g, foldMap[p.name] ?? detectFold(p.name));
    });
  }, [pieces, gauge, foldMap, ribDetails, ribGauge, detailGauge]);

  const sel: PieceAnalysis | undefined = analyses[Math.min(selected, Math.max(0, analyses.length - 1))];
  /** Выбранная деталь вяжется резинкой — тогда в блоке каретки показываем её настройки. */
  const selRib = Boolean(sel && ribDetails[sel.name]);
  /** Рог или ухо: круглая деталь, свои ряды счётчика. */
  const selCircularDetail = Boolean(sel && CIRCULAR_DETAIL_NAMES.has(sel.name));
  const gaugeForPiece = (name: string): Gauge =>
    pieceGauge(name, gauge, ribDetails, ribGauge, detailGauge);
  /** Плотность выбранной детали: у резинки свои ряды. */
  const ribLay = sel && selRib ? ribLayout(sel.maxStitches) : null;
  /** Симметричная деталь: обе стороны одинаковы, операции пишем сразу на обе. */
  const symmetricDelta = sel ? isSymmetricPiece(sel) : true;
  const selGauge: Gauge = sel ? gaugeForPiece(sel.name) : gauge;
  const invalidGauge = !(gauge.stsPer10 > 0) || !(gauge.rowsPer10 > 0);
  const fitCount = analyses.filter((a) => a.fits).length;
  const assignment = sel ? assignments[sel.name] : undefined;
  const pattern = assignment ? library.find((p) => p.id === assignment.patternId) : undefined;
  const placement = assignment?.placement ?? DEFAULT_PLACEMENT;

  useEffect(() => {
    if (!sel) {
      setFullStartRow(1);
      return;
    }
    const saved = loadKnitProgress(constructionId)[sel.name];
    const total = Math.max(1, sel.rows);
    if (saved && !saved.completed) {
      setFullStartRow(Math.min(Math.max(1, saved.row), total));
    } else {
      setFullStartRow(1);
    }
  }, [sel?.name, sel?.rows, constructionId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        dataUrl?: string;
        width?: number;
        height?: number;
        name?: string;
        patternName?: string;
        patternId?: string;
        piece?: string;
      };
      if (!data || data.type !== "ayab-pattern" || typeof data.dataUrl !== "string") return;
      const width = Number(data.width);
      const height = Number(data.height);
      if (!(width > 0) || !(height > 0) || width > 200) return;
      const target =
        data.piece && analyses.some((a) => a.name === data.piece) ? data.piece : sel?.name;
      if (!target) return;

      const name = (data.patternName || data.name || "рисунок").replace(/\.png$/i, "").trim() || "рисунок";
      const requestedId = typeof data.patternId === "string" ? data.patternId : "";
      let nextLibrary = library;
      let patternId = requestedId;

      if (requestedId && library.some((p) => p.id === requestedId)) {
        nextLibrary = library.map((p) =>
          p.id === requestedId ? { ...p, dataUrl: data.dataUrl!, width, height, name } : p,
        );
      } else {
        const created: LibraryPattern = {
          id: newPatternId(),
          dataUrl: data.dataUrl,
          width,
          height,
          name,
          createdAt: Date.now(),
        };
        patternId = created.id;
        nextLibrary = [...library, created];
      }

      const existing = assignments[target];
      const nextAssignments: Assignments = {
        ...assignments,
        [target]: {
          patternId,
          placement: existing?.placement ?? { ...DEFAULT_PLACEMENT },
        },
      };

      if (commitAyab(nextLibrary, nextAssignments)) {
        setShowAyab(true);
        setAyabError(null);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sel, library, assignments, constructionId, analyses]);

  const rowList: TechRow[] = useMemo(
    () => (sel ? buildTechRows(sel, ops[sel.name] ?? {}, partialShoulder, allRows, symmetricDelta, true) : []),
    [sel, ops, partialShoulder, allRows, symmetricDelta],
  );
  const selectedName = sel?.name;
  const checkedCount = selectedName
    ? rowList.filter((r) => checks[selectedName]?.[r.row]).length
    : 0;

  function setFold(name: string, value: boolean) {
    setFoldMap((prev) => {
      const next = { ...prev, [name]: value };
      try {
        localStorage.setItem(FOLD_KEY(constructionId), JSON.stringify(next));
      } catch {
        /* хранилище недоступно */
      }
      return next;
    });
  }

  function toggleCheck(name: string, row: number, value: boolean) {
    setChecks((prev) => {
      const piece = { ...(prev[name] ?? {}) };
      if (value) piece[row] = true;
      else delete piece[row];
      const next = { ...prev, [name]: piece };
      saveChecks(constructionId, next);
      return next;
    });
  }

  function changePartial(value: boolean) {
    setPartialShoulder(value);
    savePartial(constructionId, value);
  }

  async function importAyab(file: File) {
    setAyabError(null);
    if (!/\.png$/i.test(file.name) && file.type !== "image/png") {
      setAyabError("Нужен PNG — AYAB читает рисунок в PNG.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setAyabError("Файл больше 2 МБ — для рисунка AYAB это слишком много.");
      return;
    }
    if (!sel) return;

    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await loadImage(dataUrl);
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (width < 1 || height < 1) {
        setAyabError("Пустой PNG.");
        return;
      }
      if (width > 200) {
        setAyabError(`Ширина ${width} px — AYAB принимает не больше 200 игл.`);
        return;
      }
      const created: LibraryPattern = {
        id: newPatternId(),
        dataUrl,
        width,
        height,
        name: file.name.replace(/\.png$/i, "") || "рисунок",
        createdAt: Date.now(),
      };
      const nextLibrary = [...library, created];
      const nextAssignments: Assignments = {
        ...assignments,
        [sel.name]: {
          patternId: created.id,
          placement: assignment?.placement ?? { ...DEFAULT_PLACEMENT },
        },
      };
      if (commitAyab(nextLibrary, nextAssignments)) {
        setShowAyab(true);
        setAyabError(null);
      }
    } catch {
      setAyabError("Не удалось прочитать PNG.");
    }
  }

  function removeAyab() {
    if (!sel) return;
    const next = { ...assignments };
    delete next[sel.name];
    if (saveAssignments(constructionId, next)) {
      setAyabState({ library, assignments: next });
      setAyabError(null);
    }
  }

  async function downloadAyab() {
    if (!sel || !pattern) return;
    setAyabError(null);
    if (sel.maxStitches > 200) {
      setAyabError(`Деталь ${sel.maxStitches} петель — шире 200 игл, AYAB не примет PNG.`);
      return;
    }
    if (!(pattern.width > 0) || !(pattern.height > 0)) return;

    const width = sel.maxStitches;
    const height = sel.rows;
    const blockW = placement.repeatX > 0 ? pattern.width * placement.repeatX : width;
    const blockH = placement.repeatY > 0 ? pattern.height * placement.repeatY : height;
    const blockX =
      placement.repeatX > 0
        ? (placement.centerX ? Math.round((width - blockW) / 2) : 0) + placement.offsetX
        : 0;
    const blockY =
      placement.repeatY > 0 ? height - blockH - placement.offsetY : 0;
    if (blockW <= 0 || blockH <= 0) {
      setAyabError("Повторы рисунка дают нулевой размер.");
      return;
    }

    try {
      const image = await loadImage(pattern.dataUrl);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setAyabError("Браузер не дал canvas.");
        return;
      }

      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      for (let y = blockY; y < blockY + blockH; y += pattern.height) {
        for (let x = blockX; x < blockX + blockW; x += pattern.width) {
          ctx.drawImage(image, x, y, pattern.width, pattern.height);
        }
      }

      let blob: Blob | null = null;
      try {
        const pixels = ctx.getImageData(0, 0, width, height).data;
        blob = await encodeMonoPng(width, height, pixels);
      } catch {
        blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      }
      if (!blob) {
        setAyabError("Не удалось сохранить PNG.");
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AYAB_${filePart(pattern.name)}_${width}x${height}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setAyabError("Не удалось подготовить PNG.");
    }
  }

  function setOp(name: string, row: number, op: Op) {
    setOps((prev) => {
      const piece = { ...(prev[name] ?? {}) };
      piece[row] = op;
      const next = { ...prev, [name]: piece };
      saveOps(constructionId, next);
      return next;
    });
  }

  function resetChecks() {
    if (!sel) return;
    setChecks((prev) => {
      const next = { ...prev };
      delete next[sel.name];
      saveChecks(constructionId, next);
      return next;
    });
  }

  function openAyabEditor() {
    if (!sel) return;
    if (pattern) {
      try {
        localStorage.setItem(AYAB_EDITOR_KEY, JSON.stringify(pattern));
      } catch {
        /* хранилище недоступно */
      }
    } else {
      try {
        localStorage.removeItem(AYAB_EDITOR_KEY);
      } catch {
        /* хранилище недоступно */
      }
    }
    const width = pattern ? pattern.width : Math.max(1, Math.min(200, sel.maxStitches));
    const height = pattern ? pattern.height : Math.max(20, Math.min(200, sel.rows));
    const editorName = pattern ? pattern.name : "Новый рисунок";
    const url =
      `/ayab-editor.html?w=${width}&h=${height}&edit=${pattern ? "1" : "0"}` +
      (pattern ? `&patternId=${encodeURIComponent(pattern.id)}` : "") +
      `&piece=${encodeURIComponent(sel.name)}&name=${encodeURIComponent(editorName)}`;
    window.open(url, "_blank");
  }

  function assignPattern(patternId: string) {
    if (!sel) return;
    if (!patternId) {
      const next = { ...assignments };
      delete next[sel.name];
      if (saveAssignments(constructionId, next)) {
        setAyabState({ library, assignments: next });
        setAyabError(null);
      }
      return;
    }
    const next: Assignments = {
      ...assignments,
      [sel.name]: {
        patternId,
        placement: assignment?.placement ?? { ...DEFAULT_PLACEMENT },
      },
    };
    if (saveAssignments(constructionId, next)) {
      setAyabState({ library, assignments: next });
      setAyabError(null);
    }
  }

  function updatePlacement(patch: Partial<Placement>) {
    if (!sel || !assignment) return;
    const next: Assignments = {
      ...assignments,
      [sel.name]: {
        ...assignment,
        placement: { ...assignment.placement, ...patch },
      },
    };
    if (saveAssignments(constructionId, next)) {
      setAyabState({ library, assignments: next });
    }
  }

  function openNewAyabEditor() {
    if (!sel) return;
    try {
      localStorage.removeItem(AYAB_EDITOR_KEY);
    } catch {
      /* хранилище недоступно */
    }
    const width = Math.max(1, Math.min(200, sel.maxStitches));
    const height = Math.max(20, Math.min(200, sel.rows));
    const url =
      `/ayab-editor.html?w=${width}&h=${height}&edit=0` +
      `&piece=${encodeURIComponent(sel.name)}&name=${encodeURIComponent("Новый рисунок")}`;
    window.open(url, "_blank");
  }

  function savePhotoPattern(input: PhotoPatternSaveInput): string | null {
    const width = Math.round(input.width);
    const height = Math.round(input.height);
    if (width < 1 || width > 200 || height < 1 || height > 500) {
      return "Размер фото-схемы выходит за пределы AYAB: до 200 клеток в ширину и 500 в высоту.";
    }
    if (!/^data:image\/png;base64,/.test(input.dataUrl)) {
      return "Не удалось подготовить PNG-рисунок для библиотеки.";
    }
    const cleanName = input.name.trim().slice(0, 80) || "Фото-схема";
    const target = sel && input.assignToPiece ? sel : null;
    if (target && (width > target.maxStitches || height > target.rows)) {
      return `Рисунок ${width} × ${height} больше детали «${target.name}» (${target.maxStitches} × ${target.rows}). Уменьшите размер или сохраните его без назначения.`;
    }
    const created: LibraryPattern = {
      id: newPatternId(),
      dataUrl: input.dataUrl,
      width,
      height,
      name: cleanName,
      createdAt: Date.now(),
    };
    const nextLibrary = [...library, created];
    const nextAssignments: Assignments = target
      ? {
          ...assignments,
          [target.name]: {
            patternId: created.id,
            // Новый фото-мотив показываем на детали один раз по центру.
            // Пользователь затем сможет включить повторы или сдвинуть его в обычной панели.
            placement: {
              repeatX: 1,
              repeatY: 1,
              centerX: true,
              offsetX: 0,
              offsetY: Math.round((target.rows - height) / 2),
            },
          },
        }
      : assignments;

    if (!saveLibrary(nextLibrary)) {
      return "Библиотека рисунков не помещается в локальное хранилище.";
    }
    if (target && !saveAssignments(constructionId, nextAssignments)) {
      // Не оставляем в библиотеке рисунок, который не удалось назначить детали.
      saveLibrary(library);
      return "Не удалось назначить рисунок выбранной детали.";
    }
    setAyabState({ library: nextLibrary, assignments: nextAssignments });
    setAyabError(null);
    setShowAyab(true);
    return null;
  }

  function printSelected() {
    setPrintScope("one");
    window.setTimeout(() => window.print(), 150);
  }

  function printAll() {
    setPrintScope("all");
    window.setTimeout(() => window.print(), 250);
  }

  return (
    <div className={full ? "kn kn-full" : "kn"}>
      <div className="kn-inner">
        <header className="kn-head">
          <div>
            <div className="kn-eyebrow">Вязание · KH910 / KR850 · AYAB</div>
            <h2 className="kn-title">Петли и ряды</h2>
            <div className="kn-sub">
              {title || "Текущее построение"} · деталей: {pieces.length}
              {analyses.length > 0 ? ` · влезает: ${fitCount} из ${analyses.length}` : ""}
            </div>
          </div>
          <div className="kn-actions">
            <button type="button" className="kn-btn" onClick={() => setFull((v) => !v)}>
              {full ? "Свернуть" : "На весь экран"}
            </button>
            <button
              type="button"
              className="kn-btn kn-btn-primary"
              onClick={printSelected}
              disabled={!sel}
              title="Печать выбранной детали на A4"
            >
              Печать
            </button>
            <button
              type="button"
              className="kn-btn"
              onClick={printAll}
              disabled={analyses.length === 0}
              title="Печать всех деталей: каждая с новой страницы"
            >
              Печать всех
            </button>
          </div>
        </header>

        <div className="kn-machine-badges" aria-label="Настройки вязальной машины">
          <span>
            <b>{sel ? sel.name : "Деталь"}</b> ·{" "}
            {selRib ? "резинка 2×2 через 1" : selCircularDetail ? "круговая деталь" : "гладь"}
          </span>
          <span>
            Каретка: <b>{(selRib ? machine.ribCarriage : machine.carriage) || "—"}</b>
          </span>
          {selRib && (
            <span>
              Риббер: <b>{machine.ribRibber || "—"}</b>
            </span>
          )}
        </div>

        <section className="kn-gauge" aria-label="Плотность вязания">
          <label className="kn-field">
            <span>Петли / 10 см</span>
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              value={gauge.stsPer10 || ""}
              onChange={(e) => setGauge((g) => ({ ...g, stsPer10: num(e.target.value) }))}
            />
          </label>
          <label className="kn-field">
            <span>Ряды / 10 см</span>
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              value={gauge.rowsPer10 || ""}
              onChange={(e) => setGauge((g) => ({ ...g, rowsPer10: num(e.target.value) }))}
            />
          </label>
          <label className="kn-field">
            <span>Иглы в работе</span>
            <input
              type="number"
              min="1"
              max="200"
              step="1"
              inputMode="numeric"
              value={gauge.needles || ""}
              onChange={(e) => setGauge((g) => ({ ...g, needles: Math.round(num(e.target.value)) }))}
            />
          </label>
          <label className="kn-field">
            <span>Ряды резинки / 10 см</span>
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              placeholder="как у глади"
              value={ribGauge.rowsPer10 || ""}
              onChange={(e) => setRibGauge({ rowsPer10: num(e.target.value) })}
            />
          </label>
          {pieces.some((p) => CIRCULAR_DETAIL_NAMES.has(p.name)) && (
            <label className="kn-field">
              <span>Ряды рогов и ушей / 10 см</span>
              <input
                type="number"
                min="0"
                step="0.1"
                inputMode="decimal"
                placeholder="по счётчику"
                value={detailGauge.rowsPer10 || ""}
                onChange={(e) => setDetailGauge({ rowsPer10: num(e.target.value) })}
              />
            </label>
          )}
        </section>
                <p className="kn-hint">
          <b>{sel ? sel.name : "Деталь"}</b> —{" "}
          {selRib ? "резинка 2×2 через 1" : selCircularDetail ? "круговая деталь" : "гладь"}:{" "}
          {selRib
            ? "число петель то же, что у изделия, плотность на каретках своя"
            : selCircularDetail
              ? "рог или ухо вяжется вкруговую; ряды считаются по счётчику, он вдвое больше круговых"
              : "корпус, риббер обычно не участвует"}
        </p>
        <section className="kn-gauge kn-machine-gauge" aria-label="Настройки каретки для выбранной детали">
          {selRib ? (
            <>
              <label className="kn-field">
                <span>Плотность каретки</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="например, 5"
                  value={machine.ribCarriage}
                  onChange={(e) => setMachine((m) => ({ ...m, ribCarriage: e.target.value }))}
                />
              </label>
              <label className="kn-field">
                <span>Плотность риббера</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="например, 5"
                  value={machine.ribRibber}
                  onChange={(e) => setMachine((m) => ({ ...m, ribRibber: e.target.value }))}
                />
              </label>
              <label className="kn-field">
                <span>Кнопки / режим</span>
                <input
                  type="text"
                  placeholder="например, 2×2 через 1"
                  value={machine.ribMode}
                  onChange={(e) => setMachine((m) => ({ ...m, ribMode: e.target.value }))}
                />
              </label>
            </>
          ) : (
            <>
              <label className="kn-field">
                <span>Плотность каретки</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="например, 5.1"
                  value={machine.carriage}
                  onChange={(e) => setMachine((m) => ({ ...m, carriage: e.target.value }))}
                />
              </label>
              <label className="kn-field">
                <span>Плотность риббера</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="например, 4.2"
                  value={machine.ribber}
                  onChange={(e) => setMachine((m) => ({ ...m, ribber: e.target.value }))}
                />
              </label>
              <label className="kn-field">
                <span>Кнопки / режим</span>
                <input
                  type="text"
                  placeholder="например, пресс, 2×2"
                  value={machine.mode}
                  onChange={(e) => setMachine((m) => ({ ...m, mode: e.target.value }))}
                />
              </label>
            </>
          )}
        </section>
        {selRib && ribLay && (
          <p className="kn-hint">
            <b>Раскладка игл:</b> {ribLayoutText(ribLay)}
          </p>
        )}
        <p className="kn-hint">
          Плотность — по образцу, связанному на рабочей плотности. Игольница KH910: 200 игл, 4,5 мм
          (≈90 см). Контуры берутся без припусков на швы.
        </p>

        {pieces.length === 0 && (
          <div className="kn-empty">
            <b>В построении нет деталей.</b>
            <p>
              Добавьте в скрипт деталь через <code>writePiece(...)</code> — вкладка возьмёт её контур
              автоматически.
            </p>
          </div>
        )}

        {pieces.length > 0 && invalidGauge && (
          <div className="kn-warn">Укажите плотность больше нуля — без неё петли и ряды не посчитать.</div>
        )}

        {analyses.length > 0 && (
          <>
            <div className="kn-pieces" role="tablist" aria-label="Детали">
              {analyses.map((a, i) => (
                <button
                  key={`${a.name}-${i}`}
                  type="button"
                  role="tab"
                  aria-selected={i === selected}
                  className={`kn-piece${i === selected ? " is-active" : ""}`}
                  onClick={() => setSelected(i)}
                  title={a.name}
                >
                  <span className="kn-piece-name">{a.name}</span>
                  <span className="kn-piece-meta">
                    {fmt(splitNeedles(a.maxStitches).right)} + {fmt(splitNeedles(a.maxStitches).left)} п. · {fmt(a.rows)} р.
                  </span>
                  <span className={`kn-badge ${a.fits ? "ok" : "bad"}`}>
                    {a.fits ? "влезает" : `+${fmt(a.over)} игл`}
                  </span>
                </button>
              ))}
            </div>

            {sel && sel.error && <div className="kn-warn">{sel.error}</div>}

            {sel && !sel.error && (
              <section className="kn-detail">
                <div className="kn-stats">
                  <div className="kn-stat">
                    <span>Набрать</span>
                    <b>
                      {needleSpan(sel.firstStitches, selRib, ribLay, symmetricDelta)}
                    </b>
                    <i>номера игл на ленте · {fmt(sel.firstStitches)} петель</i>
                  </div>
                  <div className="kn-stat">
                    <span>Провязать</span>
                    <b>{fmt(sel.rows)}</b>
                    <i>рядов</i>
                  </div>
                  <div className="kn-stat">
                    <span>Макс. ширина</span>
                    <b>
                      {needleSpan(sel.maxStitches, selRib, ribLay, symmetricDelta)}
                    </b>
                    <i>номера игл на ленте · {cm(sel.widthCm)} · {fmt(sel.maxStitches)} петель</i>
                  </div>
                  <div className={`kn-stat${sel.fits ? "" : " bad"}`}>
                    <span>Игольница</span>
                    <b>
                      {fmt(selRib && ribLay?.ok ? ribLay.needles : sel.maxSpanStitches)} / {fmt(gauge.needles)}
                    </b>
                    <i>{sel.fits ? "влезает" : `не хватает ${fmt(sel.over)} игл`}</i>
                  </div>
                </div>

                <label className="kn-fold">
                  <input
                    type="checkbox"
                    checked={sel.fold}
                    onChange={(e) => setFold(sel.name, e.target.checked)}
                  />
                  <span>
                    <b>Деталь на половину (по сгибу)</b> — считать вторую половину зеркально.
                    {sel.fold ? ` Полная ширина: ${cm(sel.widthCm)}.` : ` Сейчас ширина по контуру: ${cm(sel.widthCm)}.`}
                  </span>
                </label>

                <label className="kn-fold">
                  <input
                    type="checkbox"
                    checked={partialShoulder}
                    onChange={(e) => changePartial(e.target.checked)}
                  />
                  <span>
                    <b>Плечо — частичным вязанием</b> — для рядов после горловины подставлять
                    «частичное» вместо убавок и закрытия.
                  </span>
                </label>

                <label className="kn-fold">
                  <input
                    type="checkbox"
                    checked={Boolean(ribDetails[sel.name])}
                    onChange={(e) =>
                      setRibDetails((prev) => {
                        const next = { ...prev };
                        if (e.target.checked) next[sel.name] = true;
                        else delete next[sel.name];
                        return next;
                      })
                    }
                  />
                  <span>
                    <b>Деталь из резинки</b> — ряды считать по плотности резинки
                    {ribGauge.rowsPer10 > 0 ? ` (${fmt(ribGauge.rowsPer10)} р./10 см)` : ""};
                    ширина по-прежнему по глади.
                  </span>
                </label>

                <div className="kn-panel">
                  <div className="kn-panel-head">
                    <b>Схема детали</b>
                    <span>
                      {cm(sel.widthCm)} × {cm(sel.heightCm)}
                    </span>
                  </div>
                  <PieceChart
                    analysis={sel}
                    gauge={selGauge}
                    ayab={pattern}
                    placement={placement}
                    showAyab={showAyab}
                    fineGrid={fineGrid}
                  />
                  <div className="kn-legend">
                    <span>1 клетка = {fineGrid ? "1 петля × 1 ряд" : "10 петель × 10 рядов"}</span>
                    <button
                      type="button"
                      className="kn-link"
                      onClick={() => setFineGrid((v) => !v)}
                    >
                      сетка {fineGrid ? "1×1" : "10×10"}
                    </button>
                    {sel.fold && <span>пунктир — вторая половина по сгибу</span>}
                  </div>
                </div>

                <div className="kn-panel">
                  <div className="kn-panel-head">
                    <b>Рисунок AYAB</b>
                    <span>{pattern ? `${pattern.width} × ${pattern.height} px` : "PNG, до 200 игл"}</span>
                  </div>
                  {ayabError && <div className="kn-warn kn-ayab-error">{ayabError}</div>}
                  {library.length > 0 && (
                    <div className="kn-ayab-pick">
                      <label>
                        <span>Рисунок из библиотеки</span>
                        <select
                          value={pattern?.id ?? ""}
                          onChange={(e) => assignPattern(e.target.value)}
                        >
                          <option value="">— без рисунка —</option>
                          {library.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.width}×{p.height}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="button" className="kn-btn" onClick={openNewAyabEditor}>
                        Новый
                      </button>
                      <button
                        type="button"
                        className="kn-btn"
                        title="Создать рисунок из фотографии"
                        onClick={() => setPhotoOpen(true)}
                      >
                        Из фото
                      </button>
                    </div>
                  )}
                  {pattern ? (
                    <div className="kn-ayab">
                      <img
                        className="kn-ayab-thumb"
                        src={pattern.dataUrl}
                        alt={`Рисунок AYAB: ${pattern.name}`}
                      />
                      <div className="kn-ayab-info">
                        <p className="kn-ayab-name" title={pattern.name}>
                          {pattern.name}
                        </p>
                        <p className="kn-ayab-meta">
                          1 px = 1 петля / 1 ряд · ширина {pattern.width} ≤ 200
                        </p>
                        <div className="kn-ayab-actions">
                          <button
                            type="button"
                            className="kn-btn"
                            onClick={() => setShowAyab((v) => !v)}
                          >
                            {showAyab ? "Скрыть на схеме" : "Показать на схеме"}
                          </button>
                          <button type="button" className="kn-btn" onClick={openAyabEditor}>
                            Редактировать
                          </button>
                          <button type="button" className="kn-btn" onClick={() => void downloadAyab()}>
                            Скачать PNG
                          </button>
                          <button type="button" className="kn-btn" onClick={removeAyab}>
                            Убрать с детали
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="kn-ayab-empty">
                      <p>
                        Загрузите PNG из AYAB Studio: ширина до 200 px, 1 px = 1 петля, 1 ряд = 1 ряд.
                      </p>
                      <button
                        type="button"
                        className="kn-btn kn-btn-primary"
                        onClick={() => ayabInput.current?.click()}
                      >
                        Загрузить PNG
                      </button>
                      <button type="button" className="kn-btn" onClick={openNewAyabEditor}>
                        Нарисовать
                      </button>
                      <button
                        type="button"
                        className="kn-btn"
                        title="Создать рисунок из фотографии"
                        onClick={() => setPhotoOpen(true)}
                      >
                        Из фото
                      </button>
                    </div>
                  )}
                  {pattern && (
                    <div className="kn-place">
                      <div className="kn-place-grid">
                        <label>
                          Повторов по ширине
                          <input
                            type="number"
                            min="0"
                            max="99"
                            step="1"
                            value={placement.repeatX}
                            onChange={(e) =>
                              updatePlacement({ repeatX: clampNum(e.target.value, 0, 0, 99) })
                            }
                          />
                        </label>
                        <label>
                          Повторов по высоте
                          <input
                            type="number"
                            min="0"
                            max="99"
                            step="1"
                            value={placement.repeatY}
                            onChange={(e) =>
                              updatePlacement({ repeatY: clampNum(e.target.value, 0, 0, 99) })
                            }
                          />
                        </label>
                        <label>
                          Смещение по ширине, п.
                          <input
                            type="number"
                            min="-500"
                            max="500"
                            step="1"
                            value={placement.offsetX}
                            onChange={(e) =>
                              updatePlacement({ offsetX: clampNum(e.target.value, 0, -500, 500) })
                            }
                          />
                        </label>
                        <label>
                          Смещение по высоте, р.
                          <input
                            type="number"
                            min="-500"
                            max="500"
                            step="1"
                            value={placement.offsetY}
                            onChange={(e) =>
                              updatePlacement({ offsetY: clampNum(e.target.value, 0, -500, 500) })
                            }
                          />
                        </label>
                      </div>
                      <label className="kn-place-check">
                        <input
                          type="checkbox"
                          checked={placement.centerX}
                          onChange={(e) => updatePlacement({ centerX: e.target.checked })}
                        />
                        <span>Центрировать по ширине</span>
                      </label>
                      <p className="kn-note">
                        0 повторов — заполнить всю ширину или высоту. Смещение по ширине — от центра
                        (если включена центровка) или от левого края; по высоте — от низа.
                      </p>
                    </div>
                  )}
                  <input
                    ref={ayabInput}
                    type="file"
                    accept="image/png,.png"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importAyab(file);
                      e.target.value = "";
                    }}
                  />
                  <p className="kn-note">
                    Повторы и смещение — выше. «Скачать PNG» собирает 1-битный ч/б файл{" "}
                    {fmt(sel.maxStitches)} × {fmt(sel.rows)} px под эту деталь. Ориентацию верх/низ
                    проверьте в AYAB Studio.
                  </p>
                </div>

                <div className="kn-panel">
                  <div className="kn-panel-head">
                    <b>Машина AYAB</b>
                    <span>{ayabConnLabel}</span>
                  </div>
                  <div className="kn-machine">
                    <div className="kn-machine-row">
                      {ayabConn === "connected" ? (
                        <button
                          type="button"
                          className="kn-btn"
                          onClick={() => void disconnectAyab()}
                        >
                          Отключить
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="kn-btn kn-btn-primary"
                          disabled={!serialSupported || ayabConn === "connecting"}
                          onClick={() => void connectAyab()}
                        >
                          {ayabConn === "connecting" ? "Подключаю…" : "Подключить"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="kn-btn"
                        disabled={ayabConn !== "connected"}
                        onClick={() => void requestAyabInfo()}
                      >
                        Проверить связь
                      </button>
                      <button
                        type="button"
                        className="kn-btn"
                        disabled={ayabConn !== "connected" || ayabInit === "sending"}
                        onClick={() => void initAyab()}
                      >
                        {ayabInit === "sending" ? "Инициализирую…" : "Инициализировать KH910"}
                      </button>
                    </div>
                    {ayabConn === "connected" && !ayabVersion && (
                      <p className="kn-machine-status">Порт открыт, жду ответ AYAB…</p>
                    )}
                    {ayabVersion && <p className="kn-machine-ok">{ayabVersion}</p>}
                    {ayabInit === "ok" && (
                      <p className="kn-machine-ok">KH910 инициализирован. Иглы не двигались.</p>
                    )}
                    {ayabInit === "error" && ayabInitError && (
                      <p className="kn-machine-error">{ayabInitError}</p>
                    )}
                    {ayabConnError && <p className="kn-machine-error">{ayabConnError}</p>}
                    <div className="kn-full-send">
                      <p className="kn-machine-status">
                        <b>Вязание детали:</b> {sel.rows} рядов, по{" "}
                        {Math.floor(Math.min(200, Math.round(sel.maxStitches)) / 2)} игл слева
                        и справа (всего {Math.min(200, Math.round(sel.maxStitches))}), по центру
                        машины.
                      </p>
                      <label className="kn-full-row">
                        <span>С ряда</span>
                        <input
                          type="number"
                          min="1"
                          max={Math.max(1, sel.rows)}
                          step="1"
                          value={fullStartRow}
                          disabled={
                            ayabTest === "preparing" ||
                            ayabTest === "armed" ||
                            ayabTest === "waiting" ||
                            ayabTest === "sent"
                          }
                          onChange={(e) =>
                            setFullStartRow(
                              clampNum(e.target.value, 1, 1, Math.max(1, sel.rows)),
                            )
                          }
                        />
                        <span>из {sel.rows}</span>
                      </label>
                      <label className="kn-test-check">
                        <input
                          type="checkbox"
                          checked={fullSendConfirmed}
                          onChange={(e) => setFullSendConfirmed(e.target.checked)}
                        />
                        <span>Пряжа заправлена, каретка на стороне начала ряда</span>
                      </label>
                      <button
                        type="button"
                        className="kn-btn kn-btn-primary"
                        disabled={
                          ayabConn !== "connected" ||
                          ayabInit !== "ok" ||
                          !pattern ||
                          !fullSendConfirmed ||
                          ayabTest === "preparing" ||
                          ayabTest === "armed" ||
                          ayabTest === "waiting" ||
                          ayabTest === "sent"
                        }
                        onClick={() => void startAyabFull()}
                      >
                        {ayabTest === "preparing"
                          ? "Готовлю…"
                          : ayabTest === "waiting" || ayabTest === "sent"
                            ? "Идёт вязание…"
                            : "Вязать деталь"}
                      </button>
                      <p className="kn-note">
                        Это отбор игл основной игольницы по рисунку. Для всей детали лучше
                        поставить 0 повторов — рисунок заполнит всю ширину и высоту. Резинка 2×2 и
                        двухфонтурные операции — вручную на KR850.
                      </p>
                    </div>
                    <div className="kn-test">
                      <div className="kn-test-grid">
                        <label>
                          Игл в работе
                          <input
                            type="number"
                            min="2"
                            max="200"
                            step="1"
                            value={testNeedleCount}
                            disabled={
                              ayabTest === "preparing" ||
                              ayabTest === "armed" ||
                              ayabTest === "waiting" ||
                              ayabTest === "sent"
                            }
                            onChange={(e) => {
                              const next = clampNum(e.target.value, 40, 2, 200);
                              setTestNeedleCount(next);
                              setTestStartNeedle(-Math.floor(next / 2));
                            }}
                          />
                        </label>
                        <label>
                          С иглы (0 — центр)
                          <input
                            type="number"
                            min="-100"
                            max={Math.max(-100, 99 - (testNeedleCount - 1))}
                            step="1"
                            value={testStartNeedle}
                            disabled={
                              ayabTest === "preparing" ||
                              ayabTest === "armed" ||
                              ayabTest === "waiting" ||
                              ayabTest === "sent"
                            }
                            onChange={(e) =>
                              setTestStartNeedle(
                                clampNum(
                                  e.target.value,
                                  -20,
                                  -100,
                                  Math.max(-100, 99 - (testNeedleCount - 1)),
                                ),
                              )
                            }
                          />
                        </label>
                        <label>
                          Рядов теста
                          <input
                            type="number"
                            min="1"
                            max="50"
                            step="1"
                            value={testRowCount}
                            disabled={
                              ayabTest === "preparing" ||
                              ayabTest === "armed" ||
                              ayabTest === "waiting" ||
                              ayabTest === "sent"
                            }
                            onChange={(e) =>
                              setTestRowCount(clampNum(e.target.value, 5, 1, 50))
                            }
                          />
                        </label>
                      </div>
                      <label className="kn-test-check">
                        <input
                          type="checkbox"
                          checked={testConfirmed}
                          onChange={(e) => setTestConfirmed(e.target.checked)}
                        />
                        <span>Каретка слева, пряжи нет — разрешаю тест</span>
                      </label>
                      <label className="kn-test-check">
                        <input
                          type="checkbox"
                          checked={soundEnabled}
                          onChange={(e) => {
                            setSoundEnabled(e.target.checked);
                            soundEnabledRef.current = e.target.checked;
                          }}
                        />
                        <span>Звуковой сигнал по завершении</span>
                      </label>
                      <div className="kn-test-row">
                        <button
                          type="button"
                          className="kn-btn"
                          disabled={
                            ayabConn !== "connected" ||
                            ayabInit !== "ok" ||
                            !pattern ||
                            !testConfirmed ||
                            ayabTest === "preparing" ||
                            ayabTest === "waiting" ||
                            ayabTest === "armed" ||
                            ayabTest === "sent"
                          }
                          onClick={() => void startAyabTest()}
                        >
                          {ayabTest === "preparing"
                            ? "Готовлю…"
                            : ayabTest === "armed"
                              ? "Жду каретку…"
                              : "Тест рядов"}
                        </button>
                        <button
                          type="button"
                          className="kn-btn"
                          disabled={
                            ayabTest !== "preparing" &&
                            ayabTest !== "waiting" &&
                            ayabTest !== "armed" &&
                            ayabTest !== "sent"
                          }
                          onClick={() => void stopAyabTest()}
                        >
                          Стоп
                        </button>
                      </div>
                      {!pattern && (
                        <p className="kn-note">Сначала назначьте рисунок выбранной детали.</p>
                      )}
                      {pattern && (
                        <p className="kn-note">
                          Тест возьмёт {testRowCount} ряд(ов) начиная с ряда с максимумом игл,
                          разложит по {testNeedleCount} иглам с учётом повторов и смещения. Пряжи нет.
                          «С иглы» — машинные номера: 0 центр, минус левее, плюс правее; для 40 игл
                          по центру это −20.
                        </p>
                      )}
                      {ayabTestMessage && (
                        <p
                          className={
                            ayabTest === "error"
                              ? "kn-machine-error"
                              : ayabTest === "done"
                                ? "kn-machine-ok"
                                : "kn-machine-status"
                          }
                        >
                          {ayabTestMessage}
                        </p>
                      )}
                    </div>
                    {!serialSupported && (
                      <p className="kn-note">
                        Web Serial работает в Chrome или Edge на этом компьютере. В Tauri-окне
                        подключение может быть недоступно.
                      </p>
                    )}
                    <p className="kn-note">
                      Если AYAB Desktop открыт — закройте его: порт может быть занят. «Инициализировать
                      KH910» только сообщает тип машины; иглы не двигаются.
                    </p>
                  </div>
                </div>

                <div className="kn-panel">
                  <div className="kn-panel-head">
                    <b>Технология по рядам</b>
                    <span>{rowList.length} строк</span>
                  </div>
                  <div className="kn-tech-tools">
                    <div className="kn-seg" role="group" aria-label="Что показывать">
                      <button
                        type="button"
                        className={!allRows ? "is-active" : ""}
                        onClick={() => setAllRows(false)}
                      >
                        Изменения
                      </button>
                      <button
                        type="button"
                        className={allRows ? "is-active" : ""}
                        onClick={() => setAllRows(true)}
                      >
                        Все ряды
                      </button>
                    </div>
                    <span className="kn-progress">
                      ✓ {checkedCount} / {rowList.length}
                    </span>
                    {checkedCount > 0 && (
                      <button type="button" className="kn-link" onClick={resetChecks}>
                        сбросить
                      </button>
                    )}
                  </div>
                  <div className="kn-table-wrap">
                    <table className="kn-table">
                      <thead>
                        <tr>
                          <th className="kn-check-col">✓</th>
                          <th>Ряд</th>
                          <th>Слева</th>
                          <th>Справа</th>
                          <th>{symmetricDelta ? "Δ на сторону" : "Δ по кромкам"}</th>
                          <th>Операция</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rowList.map((r) => {
                          const checked = !!checks[sel.name]?.[r.row];
                          return (
                            <tr key={r.row} className={checked ? "is-checked" : ""}>
                              <td className="kn-check-col">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => toggleCheck(sel.name, r.row, e.target.checked)}
                                  aria-label={`Отметить ряд ${r.row}`}
                                />
                              </td>
                              <td>{r.row}</td>
                              <td>{fmt(Math.floor(r.stitches / 2))}</td>
                              <td>{fmt(Math.floor(r.stitches / 2))}</td>
                              <td
                                title={
                                  symmetricDelta
                                    ? `Точно по кромкам: ${edgeDeltaText(r.leftDelta, r.rightDelta, r.center, r.centerStitches, r.delta, false)}`
                                    : undefined
                                }
                                className={
                                  r.delta === null || r.delta === 0
                                    ? ""
                                    : r.delta > 0
                                      ? "kn-delta up"
                                      : "kn-delta down"
                                }
                              >
                                {symmetricDelta
                                  ? perSideText(r.leftDelta)
                                  : edgeDeltaText(r.leftDelta, r.rightDelta, r.center, r.centerStitches, r.delta, false)}
                              </td>
                              <td className="kn-op-cell">
                                {r.delta !== null && r.delta !== 0 ? (
                                  <select
                                    className="kn-op-select"
                                    value={r.op}
                                    onChange={(e) => setOp(sel.name, r.row, e.target.value as Op)}
                                    aria-label={`Операция для ряда ${r.row}`}
                                  >
                                    <option value="dec">убавить</option>
                                    <option value="bind">закрыть</option>
                                    <option value="inc">прибавить</option>
                                    <option value="center">центр</option>
                                    <option value="part">частичное</option>
                                    <option value="none">—</option>
                                  </select>
                                ) : (
                                  "—"
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="kn-note">
                    {allRows
                      ? "Все ряды подряд — отмечайте галочками то, что уже связано."
                      : "Только ряды, где меняется число петель."}{" "}
                    {symmetricDelta
                      ? "Пишем сразу по 2 ряда: чётные; большие переходы — отдельной строкой. «+3» в ряду 2 значит по 3 с каждой стороны; пока деталь расширяется — только прибавки, пока сужается — только убавки, без зигзага."
                      : "Δ — по кромкам, а не сумма на две стороны: «+5 справа» — прибавить 5 с правой стороны, «+2 по обеим» — по 2 с каждой."}{" "}
                    Большие Δ — закрыть группу петель (горловина, плечо, подмышка).
                    {sel.fold ? " Деталь по сгибу: вторая половина зеркальна." : ""}{" "}
                    В колонке «Операция» — предложение: «убавить» по одной, «закрыть» группой,
                    «центр» — центральные петли горловины, «прибавить», «частичное» — выдвижение игл.
                    Галочка «Плечо — частичным вязанием» ставит «частичное» для рядов после горловины.
                    Можно поправить вручную. Галочки сохраняются в браузере. «Печать» — выбранная
                    деталь, «Печать всех» — весь комплект.
                  </p>
                </div>
              </section>
            )}
          </>
        )}
        {typeof document !== "undefined" && analyses.some((a) => !a.error) &&
          createPortal(
            <PrintSheets
              title={title}
              analyses={analyses.filter((a) => !a.error)}
              selected={sel && !sel.error ? sel : undefined}
              scope={printScope}
              gaugeFor={gaugeForPiece}
              machine={machine}
              allRows={allRows}
              symmetric={symmetricDelta}
              checks={checks}
              ops={ops}
              partialShoulder={partialShoulder}
            />,
            document.body,
          )}
        {photoOpen && sel && !sel.error && (
          <PhotoToPatternDialog
            piece={{ name: sel.name, width: sel.maxStitches, height: sel.rows }}
            gauge={{ stitchesPer10: selGauge.stsPer10, rowsPer10: selGauge.rowsPer10 }}
            onSave={savePhotoPattern}
            onClose={() => setPhotoOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

/** Печатные листы A4: выбранная деталь или весь комплект. */
function PrintSheets({
  title,
  analyses,
  selected,
  scope,
  gaugeFor,
  machine,
  allRows,
  symmetric,
  checks,
  ops,
  partialShoulder,
}: {
  title: string;
  analyses: PieceAnalysis[];
  selected?: PieceAnalysis;
  scope: "one" | "all";
  gaugeFor: (name: string) => Gauge;
  machine: MachineSettings;
  allRows: boolean;
  symmetric: boolean;
  checks: Checks;
  ops: Ops;
  partialShoulder: boolean;
}) {
  const list = scope === "all" ? analyses : selected ? [selected] : [];
  if (list.length === 0) return null;

  return (
    <div className="kn-print-only">
      {list.map((analysis) => (
        <PrintPiece
          key={`${analysis.name}-${analysis.rows}-${analysis.maxStitches}`}
          title={title}
          analysis={analysis}
          gauge={gaugeFor(analysis.name)}
          machine={machine}
          allRows={allRows}
          symmetric={symmetric}
          checks={checks[analysis.name] ?? {}}
          ops={ops[analysis.name] ?? {}}
          partialShoulder={partialShoulder}
        />
      ))}
    </div>
  );
}

const PRINT_COLUMNS = 3;
const PRINT_COLUMN_ROWS = 70;
const PRINT_PAGE_ROWS = PRINT_COLUMNS * PRINT_COLUMN_ROWS;

function PrintPiece({
  title,
  analysis,
  gauge,
  machine,
  allRows,
  symmetric,
  checks,
  ops,
  partialShoulder,
}: {
  title: string;
  analysis: PieceAnalysis;
  gauge: Gauge;
  machine: MachineSettings;
  allRows: boolean;
  symmetric: boolean;
  checks: Record<string, boolean>;
  ops: Record<string, Op>;
  partialShoulder: boolean;
}) {
  const rows: TechRow[] = buildTechRows(analysis, ops, partialShoulder, allRows, symmetric, true);

  if (rows.length === 0) return null;

  const pages: TechRow[][] = [];
  for (let i = 0; i < rows.length; i += PRINT_PAGE_ROWS) {
    pages.push(rows.slice(i, i + PRINT_PAGE_ROWS));
  }
  const marked = rows.filter((r) => checks[r.row]).length;

  return (
    <>
      {pages.map((page, p) => {
        const perColumn = Math.ceil(page.length / PRINT_COLUMNS);
        const columns = Array.from({ length: PRINT_COLUMNS }, (_, index) =>
          page.slice(index * perColumn, (index + 1) * perColumn),
        ).filter((column) => column.length > 0);

        return (
          <div className="kn-print-page" key={`${analysis.name}-${p}`}>
            <div className="kn-print-head">
              <h1>
                {title} · {analysis.name}
                {pages.length > 1 ? ` — лист ${p + 1} из ${pages.length}` : ""}
              </h1>
              <p>
                Плотность {fmt(gauge.stsPer10)} п. × {fmt(gauge.rowsPer10)} р. на 10 см · игл{" "}
                {fmt(gauge.needles)} · {fmt(analysis.maxStitches)} п. макс. · {fmt(analysis.rows)} р. ·{" "}
                {allRows ? "все ряды" : "только изменения"} · отмечено {marked} из {rows.length}
              </p>
              <p>
                Гладь — каретка: {machine.carriage || "—"} · риббер: {machine.ribber || "—"}
                {machine.mode ? ` · режим: ${machine.mode}` : ""}
                {" | "}
                Резинка — каретка: {machine.ribCarriage || "—"} · риббер: {machine.ribRibber || "—"}
                {machine.ribMode ? ` · режим: ${machine.ribMode}` : ""}
              </p>
            </div>
            <div className="kn-print-cols">
              {columns.map((part, index) => (
                <table className="kn-print-table" key={index}>
                  <thead>
                    <tr>
                      <th className="kn-print-check-col">✓</th>
                      <th>Ряд</th>
                      <th>Слева</th>
                      <th>Справа</th>
                      <th>Операция</th>
                      <th>{symmetric ? "Δ на сторону" : "Δ по кромкам"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {part.map((r) => (
                      <tr key={r.row}>
                        <td className="kn-print-check-col">
                          <span className={`kn-print-box${checks[r.row] ? " is-on" : ""}`}>
                            {checks[r.row] ? "✓" : ""}
                          </span>
                        </td>
                        <td>{r.row}</td>
                        <td>{Math.floor(r.stitches / 2)}</td>
                        <td>{Math.floor(r.stitches / 2)}</td>
                        <td>{OP_LABEL[r.op]}</td>
                        <td>{symmetric ? perSideText(r.leftDelta) : edgeDeltaShort(r.leftDelta, r.rightDelta, r.center, r.centerStitches, r.delta, false)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
            </div>
            {p === pages.length - 1 && (
              <>
                <p className="kn-print-note">
                  {symmetric
                    ? "По 2 ряда: только чётные. «+3» — по 3 с каждой стороны; на участке только одно направление, без прибавок и убавок подряд."
                    : "Δ — по кромкам, не сумма на две стороны: «+5 спр» — прибавить 5 с правой стороны, «+3 лев» — с левой, «по 2» — по 2 с каждой."}
                  {" "}Операция: убавить — по 1 петле с края, закрыть — группой (горловина, плечо,
                  подмышка), центр — закрыть центральные петли, прибавить — добавить, частичное — выдвинуть иглы.
                  {analysis.fold ? " Деталь дана на половину, вторая половина зеркальна." : ""}
                </p>
                <p className="kn-print-sign">Дата, подпись</p>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Схема в клетках «петля × ряд»: контур детали, её зеркало и рисунок AYAB. */
function PieceChart({
  analysis,
  gauge,
  ayab,
  placement,
  showAyab,
  fineGrid,
  planRows,
}: {
  analysis: PieceAnalysis;
  gauge: Gauge;
  ayab?: AyabPattern;
  placement?: Placement;
  showAyab: boolean;
  fineGrid: boolean;
  planRows?: TechRow[];
}) {
  const sx = gauge.stsPer10 / 10;
  const sy = gauge.rowsPer10 / 10;
  const baseW = (analysis.bounds.maxX - analysis.bounds.minX) * sx;
  const totalW = analysis.fold ? baseW * 2 : baseW;
  const H = analysis.rows;
  const pad = Math.max(3, Math.round(Math.max(totalW, H) * 0.02));
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const clipId = `knClip${uid}`;
  const patternId = `knPat${uid}`;
  const showPattern = Boolean(ayab && showAyab);
  const place = placement ?? DEFAULT_PLACEMENT;
  const blockW = ayab ? (place.repeatX > 0 ? ayab.width * place.repeatX : totalW) : 0;
  const blockH = ayab ? (place.repeatY > 0 ? ayab.height * place.repeatY : H) : 0;
  const blockX =
    ayab && place.repeatX > 0
      ? Math.round((place.centerX ? (totalW - blockW) / 2 : 0) + place.offsetX)
      : 0;
  const blockY =
    ayab && place.repeatY > 0 ? Math.round(H - blockH - place.offsetY) : 0;

  const pathFor = (mirror: boolean) =>
    analysis.points
      .map((p, i) => {
        let x: number;
        if (analysis.fold) {
          const rel = (p.x - analysis.foldX) * sx; // расстояние от линии сгиба
          x = (mirror ? -rel : rel) + baseW;
        } else {
          x = (p.x - analysis.bounds.minX) * sx;
        }
        const y = (p.y - analysis.bounds.minY) * sy;
        return `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ") + " Z";

  // Контур «по клеткам»: каждая строка — горизонтальная ступенька,
  // как в схеме KnittStyler, а не гладкая линия.
  const steppedPath = (() => {
    const rows = analysis.rowWidths;
    if (rows.length === 0) return pathFor(false);
    const n = rows.length;
    const planEdges = (i: number): readonly [number, number] | null => {
      const r = rows[i];
      const p = planRows?.[i];
      if (!r || !p) return null;
      const targetLeft = ((r.leftCm ?? 0) - analysis.bounds.minX) * sx;
      const targetRight = ((r.rightCm ?? 0) - analysis.bounds.minX) * sx;
      const center = analysis.fold ? baseW : (targetLeft + targetRight) / 2;
      const half = (p.stitches * sx) / 2;
      return [Math.max(0, center - half), Math.min(totalW, center + half)] as const;
    };
    const left = (i: number) => {
      const planned = planEdges(i);
      if (planned) return planned[0];
      const r = rows[i];
      if (!r) return 0;
      if (analysis.fold) {
        const half = Math.abs(((r.rightCm ?? 0) - (r.leftCm ?? 0)) * sx);
        return Math.max(0, baseW - half);
      }
      return ((r.leftCm ?? 0) - analysis.bounds.minX) * sx;
    };
    const right = (i: number) => {
      const planned = planEdges(i);
      if (planned) return planned[1];
      const r = rows[i];
      if (!r) return totalW;
      if (analysis.fold) {
        const half = Math.abs(((r.rightCm ?? 0) - (r.leftCm ?? 0)) * sx);
        return Math.min(totalW, baseW + half);
      }
      return ((r.rightCm ?? 0) - analysis.bounds.minX) * sx;
    };
    let d = `M ${left(0).toFixed(2)} ${H}`;
    for (let i = 0; i < n; i++) {
      const yTop = H - i - 1;
      d += ` L ${left(i).toFixed(2)} ${yTop}`;
      if (i < n - 1) d += ` L ${left(i + 1).toFixed(2)} ${yTop}`;
    }
    d += ` L ${right(n - 1).toFixed(2)} 0`;
    for (let i = n - 1; i >= 0; i--) {
      const yBottom = H - i;
      d += ` L ${right(i).toFixed(2)} ${yBottom}`;
      if (i > 0) d += ` L ${right(i - 1).toFixed(2)} ${yBottom}`;
    }
    return d + " Z";
  })();

  const vertical: number[] = [];
  const horizontal: number[] = [];
  const gridStep = fineGrid ? 1 : 10;
  const majorStep = fineGrid ? 10 : 50;
  for (let x = 0; x <= totalW + 0.001; x += gridStep) vertical.push(x);
  for (let y = 0; y <= H + 0.001; y += gridStep) horizontal.push(y);

  // Внутренние линии детали (щели для лап, разрезы): те же координаты, что у контура.
  // У детали по сгибу линия тоже зеркалится — щелей должно быть две, по одной на каждой половине.
  const innerPaths: string[] = [];
  const innerLabels: { x: number; y: number; text: string }[] = [];
  const holeInfos: { xMin: number; xMax: number; yTop: number }[] = [];
  for (const line of analysis.inner) {
    for (const mirror of analysis.fold ? [false, true] : [false]) {
      innerPaths.push(
        line
          .map((p, i) => {
            let x: number;
            if (analysis.fold) {
              const rel = (p.x - analysis.foldX) * sx; // расстояние от линии сгиба
              x = (mirror ? -rel : rel) + baseW;
            } else {
              x = (p.x - analysis.bounds.minX) * sx;
            }
            const y = (p.y - analysis.bounds.minY) * sy;
            return `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
          })
          .join(" "),
      );
    }
    // Подпись у линии: номер ряда от низа и сколько петель закрыть — чтобы не считать клетки.
    const yMid = line.reduce((sum, p) => sum + p.y, 0) / Math.max(1, line.length);
    const yChart = (yMid - analysis.bounds.minY) * sy;
    const row = Math.max(1, Math.round(H - yChart));
    const xs = line.map((p) => p.x);
    const spanSts = Math.round(Math.abs(Math.max(...xs) - Math.min(...xs)) * sx);
    const xMin = (Math.min(...xs) - analysis.bounds.minX) * sx;
    const xMax = (Math.max(...xs) - analysis.bounds.minX) * sx;
    const yTop = (Math.min(...line.map((p) => p.y)) - analysis.bounds.minY) * sy;
    innerLabels.push({
      x: (xMin + xMax) / 2,
      y: yTop - 0.75,
      text: spanSts > 0 ? `ряд ${row} · закр./набр. ${spanSts} п.` : `ряд ${row}`,
    });
    if (spanSts > 0) holeInfos.push({ xMin, xMax, yTop });
  }
  const gapLabels: { x: number; y: number; text: string }[] = [];
  const holesByX = holeInfos.slice().sort((a, b) => a.xMin - b.xMin);
  for (let i = 0; i < holesByX.length - 1; i++) {
    const gap = holesByX[i + 1].xMin - holesByX[i].xMax;
    if (gap > 0) {
      gapLabels.push({
        x: (holesByX[i].xMax + holesByX[i + 1].xMin) / 2,
        y: Math.min(holesByX[i].yTop, holesByX[i + 1].yTop) - 0.75,
        text: `между — ${Math.round(gap)} п.`,
      });
    }
  }

  return (
    <svg
      className="kn-chart"
      viewBox={`${-pad} ${-pad} ${totalW + pad * 2} ${H + pad * 2}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Схема детали ${analysis.name}: ${analysis.maxStitches} петель, ${analysis.rows} рядов${
        showPattern ? ", с рисунком AYAB" : ""
      }`}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={steppedPath} />
        </clipPath>
        {ayab && (
          <pattern
            id={patternId}
            width={ayab.width}
            height={ayab.height}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${blockX} ${blockY})`}
          >
            <image
              href={ayab.dataUrl}
              width={ayab.width}
              height={ayab.height}
              preserveAspectRatio="none"
            />
          </pattern>
        )}
      </defs>
      <rect x="0" y="0" width={totalW} height={H} className="kn-chart-bg" />
      {vertical.map((x) => (
        <line
          key={`v${x}`}
          x1={x}
          y1={0}
          x2={x}
          y2={H}
          className={x % majorStep === 0 ? "kn-grid-major" : "kn-grid"}
        />
      ))}
      {horizontal.map((y) => (
        <line
          key={`h${y}`}
          x1={0}
          y1={y}
          x2={totalW}
          y2={y}
          className={y % majorStep === 0 ? "kn-grid-major" : "kn-grid"}
        />
      ))}
      {showPattern && ayab && blockW > 0 && blockH > 0 && (
        <rect
          x={blockX}
          y={blockY}
          width={blockW}
          height={blockH}
          fill={`url(#${patternId})`}
          clipPath={`url(#${clipId})`}
          opacity={0.85}
        />
      )}
      <path d={steppedPath} className="kn-shape" fill={showPattern ? "none" : undefined} />
      {innerPaths.map((d, i) => (
        <path key={`in${i}`} d={d} className="kn-shape-inner" />
      ))}
      {innerLabels.map(({ x, y, text }, i) => (
        <text key={`il${i}`} x={x} y={y} textAnchor="middle" className="kn-chart-rowlabel">
          {text}
        </text>
      ))}
      {gapLabels.map(({ x, y, text }, i) => (
        <text key={`ig${i}`} x={x} y={y} textAnchor="middle" className="kn-chart-gaplabel">
          {text}
        </text>
      ))}
    </svg>
  );
}
