import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { encodeMonoPngDataUrl } from "./ayabPng";
import {
  MAX_PATTERN_HEIGHT,
  MAX_PATTERN_WIDTH,
  clearMaskedCells,
  countDarkCells,
  embedBitmap,
  fitCropInFrame,
  orientImage,
  proportionalHeight,
  renderPhotoPattern,
  type Bitmap,
  type CropRect,
  type GaugeAspect,
  type PhotoPatternOptions,
  type RgbaImage,
  type ToneMode,
} from "./photoToPattern";

const MAX_SOURCE_SIDE = 1600;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export interface PhotoPatternSaveInput {
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  assignToPiece: boolean;
}

interface PhotoToPatternDialogProps {
  piece: { name: string; width: number; height: number } | null;
  gauge: GaugeAspect;
  onSave: (input: PhotoPatternSaveInput) => string | null;
  onClose: () => void;
}

interface Geometry {
  usePieceFrame: boolean;
  frameWidth: number;
  frameHeight: number;
  innerWidth: number;
  innerHeight: number;
}

interface EraserState {
  key: string;
  mask: Uint8Array;
}

interface CropDraft {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  const n = Number.isFinite(value) ? Math.round(value) : fallback;
  return clamp(n, min, max);
}

function wholeCrop(image: RgbaImage): CropRect {
  return { x: 0, y: 0, width: image.width, height: image.height };
}

function isSupportedPhoto(file: File): boolean {
  return (
    /\.(jpe?g|png|webp)$/i.test(file.name) ||
    ["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(file.type.toLowerCase())
  );
}

function photoName(file: File): string {
  const base = file.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim();
  return (base || "Фото-схема").slice(0, 60);
}

function loadFallbackImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image error"));
    };
    image.src = url;
  });
}

/** Декодирует фото локально, учитывает EXIF-поворот и уменьшает рабочий кадр для быстрых пересчётов. */
async function decodePhotoFile(file: File): Promise<RgbaImage> {
  let decoded: ImageBitmap | HTMLImageElement;
  try {
    if (typeof createImageBitmap === "function") {
      decoded = await createImageBitmap(file, {
        imageOrientation: "from-image",
      } as ImageBitmapOptions);
    } else {
      decoded = await loadFallbackImage(file);
    }
  } catch {
    try {
      decoded = await loadFallbackImage(file);
    } catch {
      throw new Error(
        "Не удалось открыть фотографию. Поддерживаются JPEG, PNG и WebP; HEIC и RAW пока не читаются.",
      );
    }
  }

  try {
    const sourceWidth =
      decoded instanceof HTMLImageElement ? decoded.naturalWidth : decoded.width;
    const sourceHeight =
      decoded instanceof HTMLImageElement ? decoded.naturalHeight : decoded.height;
    if (!(sourceWidth > 0) || !(sourceHeight > 0)) throw new Error("Пустое изображение.");
    const scale = Math.min(1, MAX_SOURCE_SIDE / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Браузер не дал canvas.");
    // Прозрачные области PNG сразу кладём на белый фон.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(decoded, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    return { width, height, data: pixels.data };
  } finally {
    if (typeof ImageBitmap !== "undefined" && decoded instanceof ImageBitmap) decoded.close();
  }
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="kn-photo-slider">
      <span>
        {label}
        <output>{display ?? value}</output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export default function PhotoToPatternDialog({
  piece,
  gauge,
  onSave,
  onClose,
}: PhotoToPatternDialogProps) {
  const titleId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceCanvas = useRef<HTMLCanvasElement>(null);
  const resultCanvas = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cropDrag = useRef<{ pointerId: number; x0: number; y0: number } | null>(null);
  const eraseDrag = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const pieceWidth = piece ? Math.round(piece.width) : 0;
  const pieceHeight = piece ? Math.round(piece.height) : 0;
  const pieceFits =
    Boolean(piece) &&
    pieceWidth >= 1 &&
    pieceHeight >= 1 &&
    pieceWidth <= MAX_PATTERN_WIDTH &&
    pieceHeight <= MAX_PATTERN_HEIGHT;
  const initiallyPiece = pieceFits;

  const [source, setSource] = useState<RgbaImage | null>(null);
  const [sourceRev, setSourceRev] = useState(0);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("Фото-схема");
  const [assignToPiece, setAssignToPiece] = useState(true);

  const [sizeMode, setSizeMode] = useState<"free" | "piece">(
    initiallyPiece ? "piece" : "free",
  );
  const [manualWidth, setManualWidth] = useState(
    pieceFits ? pieceWidth : 100,
  );
  const [manualHeight, setManualHeight] = useState(
    pieceFits ? pieceHeight : 100,
  );
  const [manualWidthText, setManualWidthText] = useState(
    String(pieceFits ? pieceWidth : 100),
  );
  const [manualHeightText, setManualHeightText] = useState(
    String(pieceFits ? pieceHeight : 100),
  );
  const [lockAspect, setLockAspect] = useState(true);
  const [widthLimitNote, setWidthLimitNote] = useState<string | null>(null);

  const [toneMode, setToneMode] = useState<ToneMode>("dither");
  const [threshold, setThreshold] = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [gamma, setGamma] = useState(1);
  const [invert, setInvert] = useState(false);

  const [viewMode, setViewMode] = useState<"chart" | "fabric">("chart");
  const [zoom, setZoom] = useState(6);
  const [showGrid, setShowGrid] = useState(true);
  const [eraserOn, setEraserOn] = useState(false);
  const [eraser, setEraser] = useState<EraserState>({ key: "", mask: new Uint8Array(0) });

  const onCloseRef = useRef(onClose);
  const savingRef = useRef(saving);
  onCloseRef.current = onClose;
  savingRef.current = saving;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    dialog?.focus({ preventScroll: true });

    const focusableElements = (): HTMLElement[] => {
      if (!dialog) return [];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!savingRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = focusableElements();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (active === dialog) {
        if (event.shiftKey) {
          event.preventDefault();
          last.focus();
        }
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (
        dialog &&
        event.target instanceof Node &&
        !dialog.contains(event.target)
      ) {
        dialog.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const canvas = sourceCanvas.current;
    if (!canvas || !source) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(source.data), source.width, source.height),
      0,
      0,
    );
  }, [source]);

  const usableGauge = useMemo<GaugeAspect>(
    () =>
      gauge.stitchesPer10 > 0 && gauge.rowsPer10 > 0
        ? gauge
        : { stitchesPer10: 1, rowsPer10: 1 },
    [gauge],
  );
  const densityFallback = !(gauge.stitchesPer10 > 0 && gauge.rowsPer10 > 0);

  const rawProportionalHeight = useMemo(() => {
    if (!source || !crop) return manualHeight;
    return proportionalHeight(crop.width, crop.height, manualWidth, usableGauge);
  }, [source, crop, manualWidth, usableGauge, manualHeight]);
  const lockedHeight = clamp(rawProportionalHeight, 1, MAX_PATTERN_HEIGHT);
  const effectiveHeight = lockAspect
    ? lockedHeight
    : clampInt(manualHeight, 1, MAX_PATTERN_HEIGHT, 100);

  useEffect(() => {
    if (!lockAspect || sizeMode !== "free" || !source || !crop) return;
    const rowsPerStitch =
      (crop.height / crop.width) *
      (usableGauge.rowsPer10 / usableGauge.stitchesPer10);
    const maxFittingWidth = Math.floor(MAX_PATTERN_HEIGHT / rowsPerStitch + 1e-9);
    if (maxFittingWidth < 1) {
      // При ширине в одну петлю пропорции уже не помещаются в предел высоты:
      // честнее снять режим пропорций, чем оставлять галочку при растянутой схеме.
      setLockAspect(false);
      setManualHeight(MAX_PATTERN_HEIGHT);
      setManualHeightText(String(MAX_PATTERN_HEIGHT));
      setWidthLimitNote(
        `Кадр слишком вытянут: даже одна петля требует ${Math.ceil(rowsPerStitch)} рядов. ` +
          `Пропорции отключены, высота ограничена ${MAX_PATTERN_HEIGHT} рядами; лучше кадрировать фото.`,
      );
      clearEraserMask();
      return;
    }
    const limitedWidth = Math.min(MAX_PATTERN_WIDTH, maxFittingWidth);
    if (manualWidth > limitedWidth) {
      setManualWidth(limitedWidth);
      setManualWidthText(String(limitedWidth));
      setWidthLimitNote(
        `Чтобы сохранить пропорции, ширина уменьшена до ${limitedWidth} петель: ` +
          `иначе высота превысит ${MAX_PATTERN_HEIGHT} рядов.`,
      );
      clearEraserMask();
    }
  }, [lockAspect, sizeMode, source, crop, manualWidth, usableGauge]);

  const usePieceFrame = sizeMode === "piece" && pieceFits && Boolean(piece);
  const geometry = useMemo<Geometry | null>(() => {
    if (!source || !crop) return null;
    if (usePieceFrame) {
      const inner = fitCropInFrame(
        crop.width,
        crop.height,
        pieceWidth,
        pieceHeight,
        usableGauge,
      );
      return {
        usePieceFrame: true,
        frameWidth: pieceWidth,
        frameHeight: pieceHeight,
        innerWidth: inner.width,
        innerHeight: inner.height,
      };
    }
    const width = clampInt(manualWidth, 1, MAX_PATTERN_WIDTH, 100);
    const height = clampInt(effectiveHeight, 1, MAX_PATTERN_HEIGHT, 100);
    return {
      usePieceFrame: false,
      frameWidth: width,
      frameHeight: height,
      innerWidth: width,
      innerHeight: height,
    };
  }, [
    source,
    crop,
    usePieceFrame,
    pieceWidth,
    pieceHeight,
    usableGauge,
    manualWidth,
    effectiveHeight,
  ]);

  const settings = useMemo<Omit<PhotoPatternOptions, "width" | "height">>(
    () => ({
      brightness,
      contrast,
      gamma,
      threshold,
      invert,
      mode: toneMode,
    }),
    [brightness, contrast, gamma, threshold, invert, toneMode],
  );
  const deferredSettings = useDeferredValue(settings);
  const settingsSettling = settings !== deferredSettings;

  const rendered = useMemo<{
    bitmap: Bitmap;
    innerWidth: number;
    innerHeight: number;
  } | null>(() => {
    if (!source || !crop || !geometry) return null;
    const inner = renderPhotoPattern(source, crop, {
      ...deferredSettings,
      width: geometry.innerWidth,
      height: geometry.innerHeight,
    });
    const bitmap = geometry.usePieceFrame
      ? embedBitmap(inner, geometry.frameWidth, geometry.frameHeight)
      : inner;
    return {
      bitmap,
      innerWidth: geometry.innerWidth,
      innerHeight: geometry.innerHeight,
    };
  }, [source, crop, geometry, deferredSettings]);

  const renderKey =
    source && crop && geometry
      ? [
          sourceRev,
          crop.x,
          crop.y,
          crop.width,
          crop.height,
          geometry.frameWidth,
          geometry.frameHeight,
          geometry.innerWidth,
          geometry.innerHeight,
          geometry.usePieceFrame ? "piece" : "free",
        ].join(":")
      : "";

  const activeMask =
    rendered && eraser.key === renderKey && eraser.mask.length === rendered.bitmap.bits.length
      ? eraser.mask
      : null;
  const finalBitmap = useMemo(
    () => (rendered ? (activeMask ? clearMaskedCells(rendered.bitmap, activeMask) : rendered.bitmap) : null),
    [rendered, activeMask],
  );
  const erasedCount = useMemo(() => {
    if (!rendered || !activeMask) return 0;
    let count = 0;
    for (let i = 0; i < activeMask.length; i++) {
      if (activeMask[i] && rendered.bitmap.bits[i]) count++;
    }
    return count;
  }, [rendered, activeMask]);
  const maskedCount = useMemo(() => {
    if (!activeMask) return 0;
    let count = 0;
    for (const marked of activeMask) if (marked) count++;
    return count;
  }, [activeMask]);

  const darkCount = finalBitmap ? countDarkCells(finalBitmap) : 0;
  const totalCells = finalBitmap ? finalBitmap.width * finalBitmap.height : 0;
  const darkPercent = totalCells > 0 ? (darkCount / totalCells) * 100 : 0;
  const hasInk = darkCount > 0;
  const fitsSelectedPiece = Boolean(
    piece &&
      finalBitmap &&
      finalBitmap.width <= pieceWidth &&
      finalBitmap.height <= pieceHeight,
  );

  useEffect(() => {
    const canvas = resultCanvas.current;
    if (!canvas || !finalBitmap) return;
    canvas.width = finalBitmap.width;
    canvas.height = finalBitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rgba = new Uint8ClampedArray(finalBitmap.width * finalBitmap.height * 4);
    for (let i = 0; i < finalBitmap.bits.length; i++) {
      const value = finalBitmap.bits[i] ? 0 : 255;
      const j = i * 4;
      rgba[j] = value;
      rgba[j + 1] = value;
      rgba[j + 2] = value;
      rgba[j + 3] = 255;
    }
    ctx.putImageData(new ImageData(rgba, finalBitmap.width, finalBitmap.height), 0, 0);
  }, [finalBitmap]);

  const frameWidth = geometry?.frameWidth ?? 0;
  const frameHeight = geometry?.frameHeight ?? 0;
  const previousFrame = useRef("");
  useEffect(() => {
    if (!frameWidth || !frameHeight) return;
    const key = `${frameWidth}x${frameHeight}`;
    if (previousFrame.current === key) return;
    previousFrame.current = key;
    setZoom(Math.max(2, Math.min(12, Math.floor(560 / frameWidth))));
  }, [frameWidth, frameHeight]);

  function clearEraserMask() {
    eraseDrag.current = null;
    setEraser({ key: "", mask: new Uint8Array(0) });
  }

  async function choosePhoto(file: File) {
    setLoadError(null);
    setSaveError(null);
    if (!isSupportedPhoto(file)) {
      setLoadError("Выберите фотографию JPEG, PNG или WebP. Форматы HEIC и RAW пока не поддерживаются.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setLoadError("Файл больше 50 МБ. Уменьшите фотографию или сохраните её в JPEG/WebP.");
      return;
    }
    setLoading(true);
    try {
      const image = await decodePhotoFile(file);
      setSource(image);
      setSourceRev((v) => v + 1);
      setCrop(wholeCrop(image));
      setCropDraft(null);
      setCropDragIdle();
      setName(photoName(file));
      setSaveError(null);
      setWidthLimitNote(null);
      clearEraserMask();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Не удалось прочитать фотографию.");
    } finally {
      setLoading(false);
    }
  }

  function setCropDragIdle() {
    cropDrag.current = null;
  }

  function transformPhoto(quarterTurns: number, mirrorX = false, mirrorY = false) {
    if (!source) return;
    // Действие применяется к уже видимому кадру: отражённое фото поворачивается
    // именно так, как его видит пользователь, а не в исходных координатах.
    const next = orientImage(source, quarterTurns, mirrorX, mirrorY);
    setSource(next);
    setSourceRev((v) => v + 1);
    setCrop(wholeCrop(next));
    setCropDraft(null);
    cropDrag.current = null;
    setWidthLimitNote(null);
    clearEraserMask();
  }

  function normalizedFromPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  }

  function startCropDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!source || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = normalizedFromPointer(event);
    cropDrag.current = { pointerId: event.pointerId, x0: point.x, y0: point.y };
    setCropDraft({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
  }

  function moveCropDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = cropDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = normalizedFromPointer(event);
    setCropDraft({ x0: drag.x0, y0: drag.y0, x1: point.x, y1: point.y });
  }

  function finishCropDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = cropDrag.current;
    if (!drag || drag.pointerId !== event.pointerId || !source) return;
    cropDrag.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* захват уже потерян */
    }
    const point = normalizedFromPointer(event);
    const x0 = Math.round(Math.min(drag.x0, point.x) * source.width);
    const y0 = Math.round(Math.min(drag.y0, point.y) * source.height);
    const x1 = Math.round(Math.max(drag.x0, point.x) * source.width);
    const y1 = Math.round(Math.max(drag.y0, point.y) * source.height);
    setCropDraft(null);
    if (x1 - x0 < 1 || y1 - y0 < 1) return;
    setCrop({
      x: clamp(x0, 0, source.width - 1),
      y: clamp(y0, 0, source.height - 1),
      width: clamp(x1 - x0, 1, source.width - x0),
      height: clamp(y1 - y0, 1, source.height - y0),
    });
    clearEraserMask();
  }

  function cancelCropDrag() {
    cropDrag.current = null;
    setCropDraft(null);
  }

  function resetCrop() {
    if (!source) return;
    setCrop(wholeCrop(source));
    setCropDraft(null);
    setWidthLimitNote(null);
    clearEraserMask();
  }

  function changeSizeMode(next: "free" | "piece") {
    if (next === "piece" && !pieceFits) return;
    setSizeMode(next);
    setWidthLimitNote(null);
    clearEraserMask();
  }

  function changeManualWidth(raw: string) {
    setManualWidthText(raw);
    if (!raw.trim()) return;
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const next = clampInt(value, 1, MAX_PATTERN_WIDTH, manualWidth);
    setManualWidth(next);
    setManualWidthText(String(next));
    setWidthLimitNote(null);
    clearEraserMask();
  }

  function changeManualHeight(raw: string) {
    setManualHeightText(raw);
    if (!raw.trim()) return;
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const next = clampInt(value, 1, MAX_PATTERN_HEIGHT, manualHeight);
    setManualHeight(next);
    setManualHeightText(String(next));
    clearEraserMask();
  }

  function changeLockAspect(next: boolean) {
    if (!next) {
      setManualHeight(effectiveHeight);
      setManualHeightText(String(effectiveHeight));
    } else {
      setManualHeight(lockedHeight);
    }
    setLockAspect(next);
    setWidthLimitNote(null);
    clearEraserMask();
  }

  function cellFromResultPointer(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = resultCanvas.current;
    if (!canvas || !finalBitmap) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(
      clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 0.999999) *
        finalBitmap.width,
    );
    const y = Math.floor(
      clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 0.999999) *
        finalBitmap.height,
    );
    return { x, y };
  }

  function eraseLine(x0: number, y0: number, x1: number, y1: number) {
    if (!rendered || !geometry) return;
    const width = geometry.frameWidth;
    const length = geometry.frameWidth * geometry.frameHeight;
    const key = renderKey;
    setEraser((previous) => {
      const mask =
        previous.key === key && previous.mask.length === length
          ? previous.mask.slice()
          : new Uint8Array(length);
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let step = 0; step <= steps; step++) {
        const x = Math.round(x0 + ((x1 - x0) * step) / steps);
        const y = Math.round(y0 + ((y1 - y0) * step) / steps);
        if (x >= 0 && x < width && y >= 0 && y < geometry.frameHeight) mask[y * width + x] = 1;
      }
      return { key, mask };
    });
  }

  function startErase(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!eraserOn || !finalBitmap || event.button !== 0) return;
    event.preventDefault();
    const cell = cellFromResultPointer(event);
    if (!cell) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    eraseDrag.current = { pointerId: event.pointerId, x: cell.x, y: cell.y };
    eraseLine(cell.x, cell.y, cell.x, cell.y);
  }

  function moveErase(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = eraseDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const cell = cellFromResultPointer(event);
    if (!cell) return;
    eraseLine(drag.x, drag.y, cell.x, cell.y);
    drag.x = cell.x;
    drag.y = cell.y;
  }

  function finishErase(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = eraseDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    eraseDrag.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* захват уже потерян */
    }
  }

  function resetEraser() {
    if (!geometry) return;
    setEraser({
      key: renderKey,
      mask: new Uint8Array(geometry.frameWidth * geometry.frameHeight),
    });
  }

  async function savePattern() {
    if (!finalBitmap || !hasInk || settingsSettling || saving) return;
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName) {
      setSaveError("Введите название рисунка.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const dataUrl = await encodeMonoPngDataUrl(
        finalBitmap.width,
        finalBitmap.height,
        finalBitmap.bits,
      );
      const error = onSave({
        name: cleanName,
        dataUrl,
        width: finalBitmap.width,
        height: finalBitmap.height,
        assignToPiece: Boolean(piece) && assignToPiece && fitsSelectedPiece,
      });
      if (error) {
        setSaveError(error);
        return;
      }
      onClose();
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Не удалось сохранить рисунок в библиотеку.",
      );
    } finally {
      setSaving(false);
    }
  }

  const cropBox = (() => {
    if (!source) return null;
    if (cropDraft) {
      return {
        x: Math.min(cropDraft.x0, cropDraft.x1),
        y: Math.min(cropDraft.y0, cropDraft.y1),
        width: Math.abs(cropDraft.x1 - cropDraft.x0),
        height: Math.abs(cropDraft.y1 - cropDraft.y0),
      };
    }
    if (!crop) return null;
    return {
      x: crop.x / source.width,
      y: crop.y / source.height,
      width: crop.width / source.width,
      height: crop.height / source.height,
    };
  })();

  const fabricRatio = clamp(
    usableGauge.stitchesPer10 / usableGauge.rowsPer10,
    0.2,
    5,
  );
  const displayWidth = Math.max(1, Math.round(frameWidth * zoom));
  const displayHeight = Math.max(
    1,
    Math.round(frameHeight * zoom * (viewMode === "fabric" ? fabricRatio : 1)),
  );
  const displayGridY = frameHeight > 0 ? displayHeight / frameHeight : zoom;
  const gridVisible = showGrid && zoom >= 4;
  const pieceBlockedReason = piece
    ? pieceWidth > MAX_PATTERN_WIDTH
      ? `ширина ${pieceWidth} больше ${MAX_PATTERN_WIDTH} клеток`
      : pieceHeight > MAX_PATTERN_HEIGHT
        ? `высота ${pieceHeight} больше ${MAX_PATTERN_HEIGHT} клеток`
        : null
    : null;
  const cropLabel = source && crop
    ? `${crop.width} × ${crop.height} px из ${source.width} × ${source.height}`
    : "";

  return createPortal(
    <div className="kn kn-photo-overlay">
      <div
        ref={dialogRef}
        className="kn-photo-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="kn-photo-head">
          <div>
            <div className="kn-eyebrow">Рисунок AYAB · локальная обработка</div>
            <h3 id={titleId}>Фото → схема</h3>
            <p>
              Одна клетка — одна петля и один ряд. После сохранения это обычный рисунок
              из библиотеки: его можно назначить детали, редактировать и передавать как раньше.
            </p>
          </div>
          <button
            type="button"
            className="kn-btn kn-photo-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Закрыть окно преобразования"
          >
            ×
          </button>
        </header>

        {loadError && <div className="kn-warn kn-photo-message">{loadError}</div>}
        {saveError && <div className="kn-warn kn-photo-message">{saveError}</div>}

        <div className="kn-photo-layout">
          <section className="kn-photo-column" aria-label="Фотография и кадрирование">
            <div className="kn-photo-section-head">
              <span>1</span>
              <h4>Фото и кадр</h4>
            </div>
            {!source ? (
              <div className="kn-photo-drop">
                <p>Выберите фотографию JPEG, PNG или WebP.</p>
                <p className="kn-note">
                  Снимок не отправляется в сеть: браузер обрабатывает его прямо на этом компьютере.
                </p>
                <button
                  type="button"
                  className="kn-btn kn-btn-primary"
                  disabled={loading}
                  onClick={() => fileInput.current?.click()}
                >
                  {loading ? "Читаю фотографию…" : "Выбрать фото"}
                </button>
              </div>
            ) : (
              <>
                <div
                  className="kn-photo-crop-frame"
                  style={{ aspectRatio: `${source.width} / ${source.height}` }}
                >
                  <canvas ref={sourceCanvas} aria-label="Исходная фотография для кадрирования" />
                  <div
                    className="kn-photo-crop-overlay"
                    onPointerDown={startCropDrag}
                    onPointerMove={moveCropDrag}
                    onPointerUp={finishCropDrag}
                    onPointerCancel={cancelCropDrag}
                  >
                    {cropBox && (
                      <div
                        className="kn-photo-selection"
                        style={{
                          left: `${cropBox.x * 100}%`,
                          top: `${cropBox.y * 100}%`,
                          width: `${cropBox.width * 100}%`,
                          height: `${cropBox.height * 100}%`,
                        }}
                      />
                    )}
                    <span className="kn-photo-crop-hint">
                      Потяните по фото, чтобы выделить нужный фрагмент
                    </span>
                  </div>
                </div>
                <div className="kn-photo-actions">
                  <button
                    type="button"
                    className="kn-btn"
                    onClick={() => transformPhoto(1)}
                  >
                    Повернуть 90°
                  </button>
                  <button
                    type="button"
                    className="kn-btn"
                    onClick={() => transformPhoto(0, true, false)}
                  >
                    Отразить ↔
                  </button>
                  <button
                    type="button"
                    className="kn-btn"
                    onClick={() => transformPhoto(0, false, true)}
                  >
                    Отразить ↕
                  </button>
                  <button type="button" className="kn-btn" onClick={resetCrop}>
                    Весь кадр
                  </button>
                  <button
                    type="button"
                    className="kn-btn"
                    disabled={loading}
                    onClick={() => fileInput.current?.click()}
                  >
                    {loading ? "Читаю…" : "Другое фото"}
                  </button>
                </div>
                <p className="kn-note">Кадр: {cropLabel}. Поворот и отражения сбрасывают выделение.</p>
              </>
            )}
            <input
              ref={fileInput}
              className="kn-photo-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void choosePhoto(file);
                event.target.value = "";
              }}
            />
          </section>

          <section className="kn-photo-column" aria-label="Размер и тон схемы">
            <div className="kn-photo-section-head">
              <span>2</span>
              <h4>Размер и тон</h4>
            </div>
            {!source ? (
              <p className="kn-photo-placeholder">Сначала выберите фотографию.</p>
            ) : (
              <>
                <fieldset className="kn-photo-fieldset">
                  <legend>Размер схемы</legend>
                  <label className="kn-photo-radio">
                    <input
                      type="radio"
                      name="photo-size-mode"
                      checked={sizeMode === "free"}
                      onChange={() => changeSizeMode("free")}
                    />
                    <span>
                      <b>Свободный размер</b>
                      <small>Размер совпадает с выделенным кадром, ширину можно задать в петлях.</small>
                    </span>
                  </label>
                  {piece && (
                    <label
                      className={`kn-photo-radio${!pieceFits ? " is-disabled" : ""}`}
                      title={pieceBlockedReason ?? ""}
                    >
                      <input
                        type="radio"
                        name="photo-size-mode"
                        checked={sizeMode === "piece"}
                        disabled={!pieceFits}
                        onChange={() => changeSizeMode("piece")}
                      />
                      <span>
                        <b>Вписать в деталь «{piece.name}»</b>
                        <small>
                          {pieceFits
                            ? `Рамка ${pieceWidth} × ${pieceHeight} клеток; вокруг мотива останутся светлые поля.`
                            : `Недоступно: ${pieceBlockedReason}. Воспользуйтесь свободным размером.`}
                        </small>
                      </span>
                    </label>
                  )}
                </fieldset>

                {sizeMode === "free" ? (
                  <div className="kn-photo-size">
                    <label>
                      Ширина, петель
                      <input
                        type="number"
                        min="1"
                        max={MAX_PATTERN_WIDTH}
                        step="1"
                        value={manualWidthText}
                        onChange={(e) => changeManualWidth(e.target.value)}
                        onBlur={() => setManualWidthText(String(manualWidth))}
                      />
                    </label>
                    <label>
                      Высота, рядов
                      <input
                        type="number"
                        min="1"
                        max={MAX_PATTERN_HEIGHT}
                        step="1"
                        value={lockAspect ? String(lockedHeight) : manualHeightText}
                        disabled={lockAspect}
                        onChange={(e) => changeManualHeight(e.target.value)}
                        onBlur={() => {
                          if (!lockAspect) setManualHeightText(String(effectiveHeight));
                        }}
                      />
                    </label>
                    <label className="kn-photo-check kn-photo-check-wide">
                      <input
                        type="checkbox"
                        checked={lockAspect}
                        onChange={(e) => changeLockAspect(e.target.checked)}
                      />
                      <span>Сохранять пропорции фото по плотности</span>
                    </label>
                    {widthLimitNote && (
                      <p className="kn-photo-inline-warn kn-photo-check-wide">
                        {widthLimitNote}
                      </p>
                    )}
                  </div>
                ) : (
                  geometry && (
                    <p className="kn-photo-inline-info">
                      Мотив займёт {rendered?.innerWidth ?? geometry.innerWidth} ×{" "}
                      {rendered?.innerHeight ?? geometry.innerHeight} клеток внутри рамки{" "}
                      {geometry.frameWidth} × {geometry.frameHeight}. Поля — светлые клетки
                      второго цвета.
                    </p>
                  )
                )}

                <fieldset className="kn-photo-fieldset">
                  <legend>Как передать тона</legend>
                  <label className="kn-photo-radio">
                    <input
                      type="radio"
                      name="photo-tone-mode"
                      checked={toneMode === "dither"}
                      onChange={() => setToneMode("dither")}
                    />
                    <span>
                      <b>Фото · дизеринг</b>
                      <small>Точками передаёт плавные переходы и полутона.</small>
                    </span>
                  </label>
                  <label className="kn-photo-radio">
                    <input
                      type="radio"
                      name="photo-tone-mode"
                      checked={toneMode === "threshold"}
                      onChange={() => setToneMode("threshold")}
                    />
                    <span>
                      <b>Трафарет · порог</b>
                      <small>Чёткие контуры для логотипов, надписей и силуэтов.</small>
                    </span>
                  </label>
                </fieldset>

                <div className="kn-photo-sliders">
                  <SliderField
                    label="Яркость"
                    value={brightness}
                    min={-100}
                    max={100}
                    step={1}
                    display={brightness > 0 ? `+${brightness}` : String(brightness)}
                    onChange={setBrightness}
                  />
                  <SliderField
                    label="Контраст"
                    value={contrast}
                    min={-100}
                    max={100}
                    step={1}
                    display={contrast > 0 ? `+${contrast}` : String(contrast)}
                    onChange={setContrast}
                  />
                  <SliderField
                    label="Гамма"
                    value={gamma}
                    min={0.5}
                    max={2}
                    step={0.05}
                    display={gamma.toFixed(2)}
                    onChange={setGamma}
                  />
                  <SliderField
                    label="Порог"
                    value={threshold}
                    min={1}
                    max={254}
                    step={1}
                    onChange={setThreshold}
                  />
                </div>
                <label className="kn-photo-check">
                  <input
                    type="checkbox"
                    checked={invert}
                    onChange={(e) => setInvert(e.target.checked)}
                  />
                  <span>Поменять цвета местами (инверсия)</span>
                </label>
                <p className="kn-note">
                  Тёмная клетка — один цвет пряжи, светлая — второй. Это не обязательно должны быть
                  чёрная и белая нити; инверсия меняет, какой цвет попадёт в тёмные клетки.
                  {densityFallback
                    ? " Плотность не задана — пропорции предварительные, до 1:1."
                    : ""}
                </p>
              </>
            )}
          </section>
        </div>

        <section className="kn-photo-result" aria-label="Готовая схема">
          <div className="kn-photo-result-head">
            <div className="kn-photo-section-head">
              <span>3</span>
              <h4>Схема и ластик</h4>
            </div>
            {finalBitmap && (
              <div className="kn-photo-result-summary">
                <b>
                  {finalBitmap.width} × {finalBitmap.height}
                </b>
                <span>петель × рядов</span>
                <span>
                  тёмных клеток: {darkCount} · {darkPercent.toFixed(1)}%
                </span>
                {settingsSettling && <i>Пересчитываю…</i>}
              </div>
            )}
          </div>

          {!finalBitmap || !geometry ? (
            <p className="kn-photo-placeholder">
              Здесь появится схема: клетка в клетку, с возможностью стереть лишний фон
              ластиком до сохранения.
            </p>
          ) : (
            <>
              <div className="kn-photo-toolbar">
                <div className="kn-photo-segment" role="group" aria-label="Вид предпросмотра">
                  <button
                    type="button"
                    className={viewMode === "chart" ? "is-active" : ""}
                    aria-pressed={viewMode === "chart"}
                    onClick={() => setViewMode("chart")}
                  >
                    Схема 1×1
                  </button>
                  <button
                    type="button"
                    className={viewMode === "fabric" ? "is-active" : ""}
                    aria-pressed={viewMode === "fabric"}
                    onClick={() => setViewMode("fabric")}
                  >
                    Как на полотне
                  </button>
                </div>
                <button
                  type="button"
                  className={`kn-btn${eraserOn ? " is-active" : ""}`}
                  aria-pressed={eraserOn}
                  onClick={() => setEraserOn((v) => !v)}
                >
                  Ластик
                </button>
                <button
                  type="button"
                  className="kn-btn"
                  disabled={maskedCount === 0}
                  onClick={resetEraser}
                >
                  Сбросить ластик
                </button>
                <div className="kn-photo-zoom" aria-label="Масштаб схемы">
                  <button
                    type="button"
                    className="kn-btn"
                    aria-label="Уменьшить схему"
                    onClick={() => setZoom((v) => Math.max(1, v - 1))}
                  >
                    −
                  </button>
                  <input
                    type="range"
                    min="1"
                    max="12"
                    step="1"
                    value={zoom}
                    aria-label="Масштаб схемы"
                    onChange={(e) => setZoom(Number(e.target.value))}
                  />
                  <span>{zoom}×</span>
                  <button
                    type="button"
                    className="kn-btn"
                    aria-label="Увеличить схему"
                    onClick={() => setZoom((v) => Math.min(12, v + 1))}
                  >
                    +
                  </button>
                </div>
                <label className="kn-photo-check kn-photo-grid-toggle">
                  <input
                    type="checkbox"
                    checked={showGrid}
                    onChange={(e) => setShowGrid(e.target.checked)}
                  />
                  <span>Сетка{zoom < 4 ? " (видна с 4×)" : ""}</span>
                </label>
              </div>

              <div className="kn-photo-preview-scroll">
                <div
                  className="kn-photo-canvas-wrap"
                  style={{ width: displayWidth, height: displayHeight }}
                >
                  <canvas
                    ref={resultCanvas}
                    className={`kn-photo-result-canvas${eraserOn ? " is-eraser" : ""}`}
                    aria-label={`Схема ${finalBitmap.width} на ${finalBitmap.height} клеток. ${
                      eraserOn ? "Включён ластик." : ""
                    }`}
                    onPointerDown={startErase}
                    onPointerMove={moveErase}
                    onPointerUp={finishErase}
                    onPointerCancel={finishErase}
                  />
                  {gridVisible && (
                    <div
                      className="kn-photo-grid"
                      style={{
                        backgroundSize: `${zoom}px ${displayGridY}px`,
                      }}
                    />
                  )}
                </div>
              </div>

              <div className="kn-photo-result-foot">
                <span>
                  {viewMode === "chart"
                    ? "Клетки показаны квадратными для чтения схемы."
                    : densityFallback
                      ? "Плотность не задана — клетки показаны квадратными."
                      : `На полотне при плотности ${gauge.stitchesPer10} п. × ${gauge.rowsPer10} р. клетка шире, чем выше.`}
                </span>
                <span>
                  {eraserOn
                    ? "Ведите по схеме, чтобы сделать клетки светлыми. Это второй цвет, а не пропуск петель."
                    : "Включите ластик, чтобы вручную убрать лишний фон до сохранения."}
                </span>
                {erasedCount > 0 && <span>Стёрто тёмных клеток: {erasedCount}</span>}
              </div>
              {!hasInk && (
                <div className="kn-warn kn-photo-message">
                  В схеме нет тёмных клеток — выбирать иглы нечего. Измените порог, тон или
                  сбросьте ластик.
                </div>
              )}
              <p className="kn-note">
                Верх исходного фото остаётся верхом схемы. Перед вязанием, как и для
                нарисованного рисунка, проверьте ориентацию верх/низ в AYAB.
              </p>
            </>
          )}
        </section>

        <footer className="kn-photo-footer">
          <label className="kn-photo-name">
            <span>Название рисунка</span>
            <input
              type="text"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={saving}
              placeholder="Например, Портрет для спинки"
            />
          </label>
          {piece && (
            <label className="kn-photo-check kn-photo-assign">
              <input
                type="checkbox"
                checked={assignToPiece && fitsSelectedPiece}
                disabled={saving || !source || !fitsSelectedPiece}
                onChange={(e) => setAssignToPiece(e.target.checked)}
              />
              <span>
                Сразу назначить детали «{piece.name}» — один раз по центру
                {finalBitmap && !fitsSelectedPiece && (
                  <small className="kn-photo-assign-note">
                    Сейчас схема {finalBitmap.width} × {finalBitmap.height} больше детали{" "}
                    {pieceWidth} × {pieceHeight}. Она сохранится в библиотеку без назначения —
                    уменьшите размер или выберите вписывание в рамку.
                  </small>
                )}
              </span>
            </label>
          )}
          <div className="kn-photo-footer-actions">
            <button type="button" className="kn-btn" onClick={onClose} disabled={saving}>
              Отмена
            </button>
            <button
              type="button"
              className="kn-btn kn-btn-primary"
              disabled={!finalBitmap || !hasInk || settingsSettling || saving || !name.trim()}
              onClick={() => void savePattern()}
            >
              {saving ? "Сохраняю…" : "Сохранить в библиотеку"}
            </button>
          </div>
          <p className="kn-note kn-photo-save-note">
            Сохраняется только итоговая двухцветная схема. Исходное фото остаётся на этом
            компьютере и после закрытия окна не хранится.
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
