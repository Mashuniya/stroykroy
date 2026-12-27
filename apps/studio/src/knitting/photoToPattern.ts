/**
 * Преобразование фотографии в двухцветную схему для AYAB.
 *
 * Здесь нет React и обращений к DOM: на вход идёт уже декодированный кадр RGBA,
 * на выход — матрица клеток. Поэтому расчёт можно проверять отдельно от окна.
 * 1 клетка = 1 петля × 1 ряд. Верх изображения остаётся верхом схемы.
 */

export const MAX_PATTERN_WIDTH = 200;
export const MAX_PATTERN_HEIGHT = 500;

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ToneMode = "dither" | "threshold";

export interface PhotoPatternOptions {
  width: number;
  height: number;
  /** −100…100. */
  brightness?: number;
  /** −100…100. */
  contrast?: number;
  /** 0.25…4; 1 — без изменения. */
  gamma?: number;
  /** 0…255. */
  threshold?: number;
  invert?: boolean;
  mode?: ToneMode;
}

export interface Bitmap {
  width: number;
  height: number;
  /** 1 — тёмная клетка, 0 — светлая. Строки сверху вниз. */
  bits: Uint8Array;
}

export interface GaugeAspect {
  stitchesPer10: number;
  rowsPer10: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function assertImage(image: RgbaImage): void {
  if (
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width < 1 ||
    image.height < 1
  ) {
    throw new Error("Неверный размер изображения.");
  }
  if (image.data.length < image.width * image.height * 4) {
    throw new Error("Недостаточно пикселей изображения.");
  }
}

function assertGauge(gauge: GaugeAspect): void {
  if (
    !Number.isFinite(gauge.stitchesPer10) ||
    !Number.isFinite(gauge.rowsPer10) ||
    gauge.stitchesPer10 <= 0 ||
    gauge.rowsPer10 <= 0
  ) {
    throw new Error("Для пересчёта пропорций нужна положительная плотность.");
  }
}

/** Обрезает координаты кадра по границам изображения; остаётся хотя бы одна клетка. */
export function normalizeCrop(crop: CropRect, imageWidth: number, imageHeight: number): CropRect {
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth < 1 ||
    imageHeight < 1
  ) {
    throw new Error("Неверный размер изображения.");
  }
  const rawX = finiteOr(crop.x, 0);
  const rawY = finiteOr(crop.y, 0);
  const rawW = finiteOr(crop.width, imageWidth);
  const rawH = finiteOr(crop.height, imageHeight);
  const x0 = clamp(Math.floor(rawX), 0, imageWidth - 1);
  const y0 = clamp(Math.floor(rawY), 0, imageHeight - 1);
  const x1 = clamp(Math.ceil(rawX + rawW), x0 + 1, imageWidth);
  const y1 = clamp(Math.ceil(rawY + rawH), y0 + 1, imageHeight);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Сколько рядов нужно для ширины в петлях, чтобы изображение не вытянулось.
 * Петля и ряд имеют разную физическую высоту, поэтому одной пропорции фото мало.
 */
export function proportionalHeight(
  cropWidth: number,
  cropHeight: number,
  widthInStitches: number,
  gauge: GaugeAspect,
): number {
  assertGauge(gauge);
  if (!(cropWidth > 0) || !(cropHeight > 0) || !(widthInStitches > 0)) {
    throw new Error("Неверные пропорции кадра.");
  }
  return Math.max(
    1,
    Math.round(widthInStitches * (cropHeight / cropWidth) * (gauge.rowsPer10 / gauge.stitchesPer10)),
  );
}

/**
 * Вписывает кадр в прямоугольник детали без физического искажения.
 * Возвращает размеры мотива в клетках; поля вокруг останутся светлыми.
 */
export function fitCropInFrame(
  cropWidth: number,
  cropHeight: number,
  frameWidth: number,
  frameHeight: number,
  gauge: GaugeAspect,
): { width: number; height: number } {
  assertGauge(gauge);
  if (
    !(cropWidth > 0) ||
    !(cropHeight > 0) ||
    !Number.isInteger(frameWidth) ||
    !Number.isInteger(frameHeight) ||
    frameWidth < 1 ||
    frameHeight < 1
  ) {
    throw new Error("Неверные размеры рамки.");
  }
  // Отношение ширины к высоте в клетках: (физ. ширина / физ. высота) × плотность.
  const cellAspect = (cropWidth / cropHeight) * (gauge.stitchesPer10 / gauge.rowsPer10);
  if (cellAspect >= frameWidth / frameHeight) {
    return {
      width: frameWidth,
      height: Math.max(1, Math.min(frameHeight, Math.round(frameWidth / cellAspect))),
    };
  }
  return {
    width: Math.max(1, Math.min(frameWidth, Math.round(frameHeight * cellAspect))),
    height: frameHeight,
  };
}

function adjustedTone(value: number, options: PhotoPatternOptions): number {
  const brightness = clamp(finiteOr(options.brightness, 0), -100, 100);
  const contrast = clamp(finiteOr(options.contrast, 0), -100, 100);
  const gamma = clamp(finiteOr(options.gamma, 1), 0.25, 4);
  let v = value + brightness * 2.55;
  const factor = (100 + contrast) / 100;
  v = 128 + (v - 128) * factor;
  v = clamp(v, 0, 255);
  if (gamma !== 1) v = 255 * Math.pow(v / 255, 1 / gamma);
  return clamp(v, 0, 255);
}

interface Span {
  from: number;
  to: number;
  start: number;
  end: number;
}

function buildSpans(start: number, length: number, count: number): Span[] {
  const spans: Span[] = [];
  for (let i = 0; i < count; i++) {
    const from = start + (i * length) / count;
    const to = start + ((i + 1) * length) / count;
    spans.push({
      from: Math.floor(from),
      to: Math.ceil(to),
      start: from,
      end: to,
    });
  }
  return spans;
}

function luminanceAt(data: Uint8ClampedArray, index: number): number {
  const alpha = data[index + 3] / 255;
  // Прозрачный фон считаем белым: иначе логотип с альфа-каналом почернеет целиком.
  const r = data[index] * alpha + 255 * (1 - alpha);
  const g = data[index + 1] * alpha + 255 * (1 - alpha);
  const b = data[index + 2] * alpha + 255 * (1 - alpha);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function sampleLuminance(
  image: RgbaImage,
  crop: CropRect,
  width: number,
  height: number,
): Float32Array {
  const out = new Float32Array(width * height);
  const xSpans = buildSpans(crop.x, crop.width, width);
  const ySpans = buildSpans(crop.y, crop.height, height);

  for (let oy = 0; oy < height; oy++) {
    const ys = ySpans[oy];
    for (let ox = 0; ox < width; ox++) {
      const xs = xSpans[ox];
      let sum = 0;
      let weight = 0;
      for (let sy = ys.from; sy < ys.to; sy++) {
        const wy = Math.min(ys.end, sy + 1) - Math.max(ys.start, sy);
        if (wy <= 0) continue;
        for (let sx = xs.from; sx < xs.to; sx++) {
          const wx = Math.min(xs.end, sx + 1) - Math.max(xs.start, sx);
          if (wx <= 0) continue;
          const w = wx * wy;
          const i = (sy * image.width + sx) * 4;
          sum += luminanceAt(image.data, i) * w;
          weight += w;
        }
      }
      // Усреднение по площади не даёт мелким контрастным деталям «пропасть» при уменьшении.
      out[oy * width + ox] = weight > 0 ? sum / weight : 255;
    }
  }
  return out;
}

/** Фото → матрица клеток. Результат детерминирован и не зависит от окружения браузера. */
export function renderPhotoPattern(
  image: RgbaImage,
  cropInput: CropRect,
  options: PhotoPatternOptions,
): Bitmap {
  assertImage(image);
  const width = Math.trunc(options.width);
  const height = Math.trunc(options.height);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_PATTERN_WIDTH ||
    height > MAX_PATTERN_HEIGHT
  ) {
    throw new Error(
      `Размер схемы должен быть от 1 до ${MAX_PATTERN_WIDTH} клеток в ширину и до ${MAX_PATTERN_HEIGHT} в высоту.`,
    );
  }

  const crop = normalizeCrop(cropInput, image.width, image.height);
  const values = sampleLuminance(image, crop, width, height);
  const threshold = clamp(finiteOr(options.threshold, 128), 0, 255);
  const mode: ToneMode = options.mode === "threshold" ? "threshold" : "dither";
  const bits = new Uint8Array(width * height);

  for (let i = 0; i < values.length; i++) values[i] = adjustedTone(values[i], options);

  if (mode === "threshold") {
    for (let i = 0; i < values.length; i++) bits[i] = values[i] < threshold ? 1 : 0;
  } else {
    // Классический Floyd–Steinberg: ошибка округления переходит в соседние клетки.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const old = clamp(values[i], 0, 255);
        const dark = old < threshold;
        bits[i] = dark ? 1 : 0;
        const error = old - (dark ? 0 : 255);
        if (x + 1 < width) values[i + 1] += (error * 7) / 16;
        if (y + 1 < height) {
          const below = i + width;
          if (x > 0) values[below - 1] += (error * 3) / 16;
          values[below] += (error * 5) / 16;
          if (x + 1 < width) values[below + 1] += error / 16;
        }
      }
    }
  }

  if (options.invert) {
    for (let i = 0; i < bits.length; i++) bits[i] ^= 1;
  }

  return { width, height, bits };
}

/** Располагает готовый мотив по центру полного прямоугольника; поля — клетки второго цвета. */
export function embedBitmap(bitmap: Bitmap, frameWidth: number, frameHeight: number): Bitmap {
  if (
    !Number.isInteger(frameWidth) ||
    !Number.isInteger(frameHeight) ||
    frameWidth < 1 ||
    frameHeight < 1 ||
    bitmap.width > frameWidth ||
    bitmap.height > frameHeight
  ) {
    throw new Error("Мотив не помещается в рамку.");
  }
  const bits = new Uint8Array(frameWidth * frameHeight);
  const left = Math.floor((frameWidth - bitmap.width) / 2);
  const top = Math.floor((frameHeight - bitmap.height) / 2);
  for (let y = 0; y < bitmap.height; y++) {
    bits.set(
      bitmap.bits.subarray(y * bitmap.width, (y + 1) * bitmap.width),
      (top + y) * frameWidth + left,
    );
  }
  return { width: frameWidth, height: frameHeight, bits };
}

/** Ластик: в отмеченных клетках остаётся только второй цвет, без пересчёта фотографии. */
export function clearMaskedCells(bitmap: Bitmap, mask: Uint8Array): Bitmap {
  if (mask.length !== bitmap.bits.length) throw new Error("Маска ластика не совпадает со схемой.");
  const bits = bitmap.bits.slice();
  for (let i = 0; i < bits.length; i++) if (mask[i]) bits[i] = 0;
  return { ...bitmap, bits };
}

export function countDarkCells(bitmap: Bitmap): number {
  let count = 0;
  for (const bit of bitmap.bits) count += bit ? 1 : 0;
  return count;
}

function rotateClockwise(image: RgbaImage): RgbaImage {
  const width = image.height;
  const height = image.width;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const from = (y * image.width + x) * 4;
      const to = (x * width + (image.height - 1 - y)) * 4;
      data[to] = image.data[from];
      data[to + 1] = image.data[from + 1];
      data[to + 2] = image.data[from + 2];
      data[to + 3] = image.data[from + 3];
    }
  }
  return { width, height, data };
}

function mirrorHorizontal(image: RgbaImage): RgbaImage {
  const data = new Uint8ClampedArray(image.data.length);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const from = (y * image.width + x) * 4;
      const to = (y * image.width + (image.width - 1 - x)) * 4;
      data[to] = image.data[from];
      data[to + 1] = image.data[from + 1];
      data[to + 2] = image.data[from + 2];
      data[to + 3] = image.data[from + 3];
    }
  }
  return { ...image, data };
}

function mirrorVertical(image: RgbaImage): RgbaImage {
  const data = new Uint8ClampedArray(image.data.length);
  const rowBytes = image.width * 4;
  for (let y = 0; y < image.height; y++) {
    data.set(
      image.data.subarray(y * rowBytes, (y + 1) * rowBytes),
      (image.height - 1 - y) * rowBytes,
    );
  }
  return { ...image, data };
}

/** Поворот на 90° по часовой стрелке и отражения — в том порядке, в котором их видит пользователь. */
export function orientImage(
  image: RgbaImage,
  quarterTurnsClockwise: number,
  flipX = false,
  flipY = false,
): RgbaImage {
  assertImage(image);
  let out = image;
  const turns = ((Math.trunc(quarterTurnsClockwise) % 4) + 4) % 4;
  for (let i = 0; i < turns; i++) out = rotateClockwise(out);
  if (flipX) out = mirrorHorizontal(out);
  if (flipY) out = mirrorVertical(out);
  return out;
}
