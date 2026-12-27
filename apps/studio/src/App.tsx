import { NeckThumbs } from "./NeckThumbs";
import { LinksScreen } from "./LinksScreen.js";
import { SWEATSHIRT_SCRIPT } from "./builtinSweatshirt";
import { RbView } from "./RbView";
import { VarsPopup } from "./VarsPopup";
import { loadPdfFont } from "./pdfFont";
import { OPTION_BLOCKS, blockOf, optionRank } from "./optionBlocks";
import { writeXlsx, readXlsx } from "./xlsxLite";
import { buildOrderSheets, parseOrderSheets, findByCode } from "./order";
import type { OrderIn, OrderOut } from "./order";
import { loadModels, saveModels, nextModelCode, snapshotToOrderIn, snapshotToParamText } from "./models";
import type { SavedModel } from "./models";
import { ModelsPage } from "./ModelsPage";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  DEFAULT_MEASUREMENTS_W_164_96_104,
  DEFAULT_EASES,
  leko,
  MEASUREMENT_INFO, MEASUREMENT_ORDER, EASE_INFO, USER_EASE_GROUPS, ostName,
  STANDARD_FIGURE_GROUPS, getStandardFigure, findStandardFigure,
  BOY_FIGURES, BOY_FIGURE_GROUPS, getBoyFigure, findBoyFigure,
  GIRL_FIGURES, GIRL_FIGURE_GROUPS, getGirlFigure, findGirlFigure, DEFAULT_KID_FIGURE_ID,
  MEN_FIGURES, MEN_FIGURE_GROUPS, getMenFigure, findMenFigure, kidMeasurementName,
  type Measurements,
  type Eases,
  applyParamList, evalParamExpr, type ParamListLine,
} from "@stroykroy/pattern-engine";
import NumberField from "./NumberField.js";
import { readUserInputs, writeUserInputs } from "./userInputs.js";

/** Ссылка vscode://file/... — путь только прямыми слэшами, иначе VS Code не открывает файл. */
/** Открыть файл в VS Code через мастерскую: браузер блокирует ссылки vscode://. */
function openFileInVsCode(dir: string, file: string, line: number): void {
  const abs = String(dir).replace(/\\/g, "/").replace(/\/+$/, "") + "/" + String(file).replace(/\\/g, "/");
  fetch(`/__watch/open?path=${encodeURIComponent(abs)}&line=${line}`).catch(() => {
    window.location.href = "vscode://file/" + encodeURI(abs) + ":" + line;
  });
}
function vscodeUrl(dir: string, file: string, line: number): string {
  const p = String(dir).replace(/\\/g, "/").replace(/\/+$/, "") + "/" + String(file).replace(/\\/g, "/");
  return "vscode://file/" + encodeURI(p).replace(/\+/g, "%2B") + ":" + line;
}

import {
  loadConstructions, loadConstructionsFull, saveConstructions, loadSelectedId, saveSelectedId,
  createConstruction, guessKind, craftOf, ELEMENT_ROLES, SECTIONS, MODES, modeOf, CATEGORY_HINTS, KIND_TITLES, SHOP_MAX_PHOTOS, type SavedConstruction, type ElementKind, type ElementLink, type ShopInfo,
} from "./constructions.js";
import { photoToDataUrl, dataUrlKb } from "./shopPhoto.js";
import { runChain, linksOf, findBaseFor } from "./chain.js";
import Catalog, { allowedElements } from "./Catalog.js";
import { applyCatalogFile } from "./catalogFile.js";
import GitSync from "./GitSync.js";
import FolderWatch from "./FolderWatch.js";
import StepsEditor from "./StepsEditor.js";
import SketchPanel from "./SketchPanel.js";
import KnittingTab from "./knitting/KnittingTab";
import { dragXf, rotateXf, rotationStep, ZERO_XF, type Xf } from "./pieceMove.js";

const EMPTY_XF: Record<string, Xf> = {};
const EMKO_BUILTIN_ID = "emko-dress-builtin";
const SWEAT_BUILTIN_ID = "wsw210-sweatshirt-builtin";
const MANISHKA_BUILTIN_ID = "manishka-machine-builtin";
/** Флаг «манишка уже добавлена в список»: удалил — не вернётся (как у свитшота). */
const MANISHKA_SEEDED_KEY = "stroykroy.manishkaSeeded1";
/** Флаг «встроенное платье ЕМКО уже показывалось»: удалил — не вернётся при следующем запуске. */
const EMKO_SEEDED_KEY = "stroykroy.emkoSeeded1";
const EMKO_DRESS_SCRIPT = `// ЕМКО СЭВ — базовая конструкция платья (спинка + перед), группа «Ж».
// Перенесено 1:1 из формул таблицы 7 методики (это то самое построение,
// что раньше было в отдельной вкладке «Формулы ЕМКО»). Мерки M.rz7...rz57
// и прибавки P.* — смотрите/правьте во вкладке «Мерки и прибавки».
//
// Что показывать пользователю — это пробный чертёж: все мерки и основные прибавки.
// Меняйте галочками во вкладке «Мерки и прибавки» или прямо здесь.
userInputs([
  "rz7", "rz9", "rz12", "rz13", "rz14", "rz15",
  "rz18", "rz19", "rz34", "rz35", "rz36", "rz38",
  "rz39", "rz40", "rz44", "rz45", "rz46", "rz47",
  "rz57",
  "PK_31_33", "PK_33_35", "PK_35_37", "P_411_470", "P_511_570"
]);

// --- Прибавки, которые может менять покупатель (ease_*) ---
// userEase("ease_имя") возвращает значение покупателя; не задано — берём прибавку из P (по умолчанию из книги).
// Диапазон — переменные ease_имя_min / ease_имя_max, "размер в лекалах" — pattern (участок без прибавки).
// ⚠ Диапазоны (по умолчанию -3…+6 см от значения книги) и список прибавок — предположение: поправьте под себя.
const ease_back_width = userEase("ease_back_width", { title: "Прибавка к ширине спинки", pattern: "pattern_back_width", consumer: "ease_back_width", unit: "см" }) ?? P.PK_31_33;
const pattern_back_width = 0.5*M.rz47;
const ease_back_width_min = P.PK_31_33 - 3;
const ease_back_width_max = P.PK_31_33 + 6;
const ease_armhole_width = userEase("ease_armhole_width", { title: "Прибавка к ширине проймы", pattern: "pattern_armhole_width", consumer: "ease_armhole_width", unit: "см" }) ?? P.PK_33_35;
const pattern_armhole_width = M.rz57;
const ease_armhole_width_min = P.PK_33_35 - 3;
const ease_armhole_width_max = P.PK_33_35 + 6;
const ease_front_width = userEase("ease_front_width", { title: "Прибавка к ширине полочки", pattern: "pattern_front_width", consumer: "ease_front_width", unit: "см" }) ?? P.PK_35_37;
const pattern_front_width = 0.5*(M.rz45 + M.rz15 - P.a8 - M.rz14);
const ease_front_width_min = P.PK_35_37 - 3;
const ease_front_width_max = P.PK_35_37 + 6;
const ease_armhole_depth = userEase("ease_armhole_depth", { title: "Прибавка на углубление проймы", pattern: "pattern_armhole_depth", consumer: "ease_armhole_depth", unit: "см" }) ?? P.P_depth;
const pattern_armhole_depth = 0.49*M.rz38;
const ease_armhole_depth_min = 0;
const ease_armhole_depth_max = P.P_depth + 3;
const ease_waist = userEase("ease_waist", { title: "Прибавка к обхвату талии", pattern: "pattern_waist", consumer: "ease_waist", unit: "см" }) ?? P.P_411_470;
const pattern_waist = 0.5*M.rz18;
const ease_waist_min = P.P_411_470 - 3;
const ease_waist_max = P.P_411_470 + 6;
const ease_hips = userEase("ease_hips", { title: "Прибавка к обхвату бёдер", pattern: "pattern_hips", consumer: "ease_hips", unit: "см" }) ?? P.P_511_570;
const pattern_hips = 0.5*M.rz19;
const ease_hips_min = P.P_511_570 - 3;
const ease_hips_max = P.P_511_570 + 6;
const ease_back_length = userEase("ease_back_length", { title: "Прибавка к длине спинки", pattern: "pattern_back_length", consumer: "ease_back_length", unit: "см" }) ?? P.P_11_91;
const pattern_back_length = M.rz40 + (M.rz7 - M.rz9);
const ease_back_length_min = P.P_11_91 - 3;
const ease_back_length_max = P.P_11_91 + 4;
const ease_front_length = userEase("ease_front_length", { title: "Прибавка к длине переда", pattern: "pattern_front_length", consumer: "ease_front_length", unit: "см" }) ?? P.P_47_97;
const pattern_front_length = M.rz7 - M.rz9;
const ease_front_length_min = P.P_47_97 - 3;
const ease_front_length_max = P.P_47_97 + 4;
// дальше все формулы читают P — подменяем в нём прибавки значениями покупателя (формулы ниже не менялись)
P = { ...P, PK_31_33: ease_back_width, PK_33_35: ease_armhole_width, PK_35_37: ease_front_width, P_depth: ease_armhole_depth, P_411_470: ease_waist, P_511_570: ease_hips, P_11_91: ease_back_length, P_47_97: ease_front_length };

// --- Припуски: seam_allowance — основной припуск на швы, hem — подгиб низа; их пределы объявляют spec_*_max ---
const seam_allowance = input("seam_allowance", 1);
const hem = userAllowance("hem", { title: "Припуск на подгиб низа" }) ?? 4;
const spec_seam_allowance_max = 2;
const spec_hem_max = 6;

// Небольшой помощник: строит дугу по центру/радиусу через две точки на ней —
// всегда КОРОТКИМ путём (не более 180°). Без этой нормализации угла на стыке
// +180/-180 дуга иногда "улетала" в обход круга длинным путём — именно это
// и давало на чертеже то, что выглядело как прямые линии не в тех местах.
function arcThrough(center, radius, from, to) {
  const a1 = Math.atan2(from.y - center.y, from.x - center.x) * 180 / Math.PI;
  const a2raw = Math.atan2(to.y - center.y, to.x - center.x) * 180 / Math.PI;
  let diff = a2raw - a1;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return arc(center, radius, a1, a1 + diff);
}

// Из двух точек пересечения берёт правую (с большим x) — это "вправо" из таблицы ЕМКО.
function rightOf(a, b) { return a.x > b.x ? a : b; }
// То же для "вверх" (меньше y — выше на чертеже) и "влево".
function upperOf(a, b) { return a.y < b.y ? a : b; }
function leftOf(a, b) { return a.x < b.x ? a : b; }

// --- Сетка (спинка) ---
const t11 = point(0, 0);
const t31 = point(0, M.rz39 + P.P_11_31);                          // линия груди (Г)
const t41 = point(0, M.rz40 + P.P_11_41);                          // линия талии (Т)
const t51 = point(0, t41.y + 0.65*(M.rz7 - M.rz12) + P.P_41_51);   // линия бёдер (Б)

// --- Ширина по линии груди ---
const w3133 = 0.5*M.rz47 + P.PK_31_33;
const w3335 = M.rz57 + P.PK_33_35;
const w3537 = 0.5*(M.rz45 + M.rz15 - P.a8 - M.rz14) + P.PK_35_37;
const t33 = point(w3133, t31.y);
const t35 = point(w3133 + w3335, t31.y);
const t37 = point(w3133 + w3335 + w3537, t31.y);

// --- Перед: своя вертикаль от t37 ---
const t47 = point(t37.x, t31.y + (M.rz40 - M.rz39) + P.P_37_47);
const t57 = point(t37.x, t47.y + 0.65*(M.rz7 - M.rz12) + P.P_47_57);

// --- Пройма: вершины и глубина ---
const t13 = point(t33.x, t31.y - (0.49*M.rz38 + P.P_33_13));
const t15 = point(t35.x, t31.y - (0.43*M.rz38 + P.P_35_15));
const t331 = point(t33.x, t31.y + P.P_depth);
const t351 = point(t35.x, t31.y + P.P_depth);

// --- Нижняя дуга проймы — спинка ---
const L17 = 0.62*w3335 + P.a17;
const t341 = point(t33.x + L17, t331.y);
const L19 = 0.62*w3335 + P.a19;
const t332 = point(t33.x, t331.y - L19);

// --- Нижняя дуга проймы — перед ---
const L18 = 0.38*w3335 - P.a18;
const t341p = point(t35.x - L18, t351.y);
const L21 = 0.38*w3335 - P.a21;
const t352 = point(t35.x, t351.y - L21);

// --- Горловина и плечо спинки ---
const w1112 = 0.18*M.rz13 + P.P_neck_w;
const t12 = point(w1112, 0);
const h12121 = 0.07*M.rz13 + P.P_neck_d;
const t121 = point(w1112, -h12121);

// Строка 30: t14 — на дуге из t13 (центр t332, радиус |t332-t13|), в 3.5-0.08*rz47
// вправо от t13 (по хорде дуги).
const seg1314 = 3.5 - 0.08*M.rz47;
const t14 = rightOf(intersectCircles(t13, seg1314, t332, dist(t332, t13), 1), intersectCircles(t13, seg1314, t332, dist(t332, t13), -1));


// --- Вытачка на выпуклость лопаток ---
const t32 = point(0.17*M.rz47 + 0.5*P.PK_31_33, t31.y); // строка 32: 0.17·Т47+П, где П = 0.5·ПК31-33 (по книге 31-32 = 6.90)
const t122 = point(t121.x + P.k31*(t14.x - t121.x), t121.y + P.k31*(t14.y - t121.y));
const t22 = point((t122.x + t32.x)/2, (t122.y + t32.y)/2);
const [t122p] = rotate([t122], t22, -P.beta34);

// Строка 35: t14p ("14'") — пересечение дуги (центр t122, радиус |t122p-t14|) с
// дугой из t13 (центр t332, радиус |t332-t13|), вправо.
const t14p = rightOf(intersectCircles(t122, dist(t122p, t14), t332, dist(t332, t13), 1), intersectCircles(t122, dist(t122p, t14), t332, dist(t332, t13), -1));
// Строки 36/36.1: t141 — пересечение дуг (центр t22, радиус |t22-t14p|) и
// (центр t121, радиус |t121-t14|), вправо; прямая
// t121-t141 пересекает продолжение t22-t122p в точке t123p (левый край вытачки на плече).
const t141 = rightOf(intersectCircles(t22, dist(t22, t14p), t121, dist(t121, t14), 1), intersectCircles(t22, dist(t22, t14p), t121, dist(t121, t14), -1));
const t123p = intersectDirections(t121, seg(t121, t141).angle1, t22, seg(t22, t122p).angle1);
// Строка 37: t123 — правый край вытачки на плече: на продолжении t22-t122 на расстоянии |t22-t123p|.
const t123 = layOff(t22, seg(t22, t122).angle1, dist(t22, t123p));

// --- Оформление линии горловины спинки (строки 28, 38-40; рис.17) ---
const t112 = point(0.25*w1112, 0);                                              // строка 28: 11-112 = 0.25·/11-12/
const t113 = intersectDirections(t11, 90, t121, seg(t123p, t121).angle1);       // строка 38.1: вертикаль из t11 ∩ продолжение /123'-121/
const t114 = upperOf(intersectCircles(t121, dist(t121, t113) - P.a39, t112, dist(t121, t113) - P.a39, 1), intersectCircles(t121, dist(t121, t113) - P.a39, t112, dist(t121, t113) - P.a39, -1)); // строки 39, 39.1 — центр дуги горловины
const dNeckBack = arcThrough(t114, dist(t121, t113) - P.a39, t121, t112);       // строка 40: дуга от 121 до 112, дальше прямая 112-11
const segNeckBk = segment(t112, t11);

// --- Перед, группа Ж (строки 45-54 табл.7; рис.19-20) ---
// Выступ живота и вытачка на живот (строки 44 и 46) в книге есть только для
// групп М, Ма, Д1-2 — у Ж их нет, центр груди откладывается прямо от средней
// линии переда (строка 45: 47-46 = 0.5*Т46+П).
const t46 = point(t47.x - (0.5*M.rz46 + 0.5*P.PK_35_37), t47.y);    // строка 45: 0.5·Т46+П, где П = 0.5·ПК35-37
const t36 = point(t46.x, t46.y - (M.rz36 - M.rz35));               // строка 47: вверх по вертикали
const t371 = point(t36.x + dist(t47, t46), t36.y);                 // строка 48: 36-371 = 47-46, вправо

// --- Вытачка на выпуклость груди (строки 49-50.2) ---
const r49 = M.rz35 - M.rz34 + 0.5*P.PK_35_37;                     // строка 49 (прибавка по примечанию: П36-372 = 0.5·П35-37)
const t372 = point(t36.x + r49, t36.y);
const w501 = 0.5*(M.rz15 - P.a8 - M.rz14) - 0.25*P.PK_35_37;       // строка 50.1: ширина вытачки
const t372p = upperOf(intersectCircles(t36, r49, t372, w501, 1), intersectCircles(t36, r49, t372, w501, -1)); // вверх по хорде дуги из t372
const t371p = layOff(t36, seg(t36, t372p).angle1, dist(t36, t371)); // строка 50.2: на продолжении t36-t372p

// --- Горловина и плечо переда (строки 51-54) ---
const w361 = 0.18*M.rz13 + P.P_necklineF_w;                        // строка 51
const t361 = layOff(t371p, seg(t371p, t36).angle1, w361);           // влево по /371'-36/
const r3616 = M.rz44 - (M.rz40 + 0.07*M.rz13) - (M.rz36 - M.rz35);  // строка 52 (Ж)
const t16 = upperOf(intersectCircleDirection(t36, r3616, t361, seg(t36, t371p).angle1 - 90, 1), intersectCircleDirection(t36, r3616, t361, seg(t36, t371p).angle1 - 90, -1)); // дуга вверх до перпендикуляра из t361
const t14pp = leftOf(intersectCircles(t16, dist(t121, t14), t352, dist(t352, t15), 1), intersectCircles(t16, dist(t121, t14), t352, dist(t352, t15), -1)); // строка 53: дуга влево до дуги из t15 (центр t352)
const h54 = 0.205*M.rz13;
const t161 = layOff(t16, seg(t16, t361).angle1, h54);               // строка 54: вниз по /16-361/
const t17 = intersectDirections(t161, seg(t36, t371p).angle1, t371p, seg(t36, t371p).angle1 - 90); // строка 54: из t161 вправо ⊥ до ⊥ из t371p

// --- Линия горловины переда (строки 55-57) ---
// t171: вверх по продолжению /371'-17/ до продолжения /14''-16/; радиус дуги = |t16-t171| - а56
// (а56 в примечаниях книги не уточнена — пока 0, т.е. радиус просто |t16-t171|).
const t171 = intersectDirections(t17, seg(t36, t371p).angle1 - 90, t14pp, seg(t14pp, t16).angle1);
const t172 = upperOf(intersectCircles(t16, dist(t16, t171), t17, dist(t16, t171), 1), intersectCircles(t16, dist(t16, t171), t17, dist(t16, t171), -1)); // центр дуги горловины
const dNeckFr = arcThrough(t172, dist(t16, t171), t16, t17);


// --- Средняя линия спинки, низ и боковой шов (строки 1, 2, 12, 23-26; боковой шов — по строке 17) ---
const t21 = point(0, 0.3*M.rz40 + P.P_11_21);                          // строка 2: линия лопаток
const t411 = point(P.O_center, t41.y);                                  // строка 24: отведение средней линии на талии (О41)
const t511 = point(P.O_center, t51.y);                                  // строка 25: на линии бёдер (О51)
const t91 = point(0, M.rz40 + (M.rz7 - M.rz9) + P.P_11_91);             // строка 1: низ спинки (платье)
const t911 = point(P.O_center, t91.y);                                  // строка 26: на линии низа (О91)
const t97 = point(t37.x, t47.y + (M.rz7 - M.rz9) + P.P_47_97);          // строка 12: низ переда (платье)
// Боковой шов (строка 17): вертикаль вниз из t341 до уровней талии, бёдер и низа.
const t441 = point(t341.x, t41.y);
const t541 = point(t341.x, t51.y);
const t941 = point(t341.x, t91.y);
const t441p = point(t341p.x, t47.y);
const t541p = point(t341p.x, t57.y);
const t941p = point(t341p.x, t97.y);

// --- Ширина изделия по талии и бёдрам (строки 61-62) ---
const t470 = point(t411.x + 0.5*M.rz18 + P.P_411_470, t41.y);           // строка 61: /470-47/ — сумма вытачек по талии
const t570 = point(t511.x + 0.5*M.rz19 + P.P_511_570, t51.y);           // строка 62: /570-57/ — разница ширин по бёдрам и груди
const sumWaist = t47.x - t470.x;
const sumHip = t57.x - t570.x;

// --- Контуры (для наглядности) ---
const plCtrBk = polyline(t11, t21, t411, t511, t911);                   // средняя линия спинки (строка 26)
const plSideBk = polyline(t341, t441, t541, t941);                      // боковой шов спинки
const plSideFr = polyline(t341p, t441p, t541p, t941p);                  // боковой шов переда
const plHemBk = polyline(t911, t941);                                   // низ спинки
const plHemFr = polyline(t941p, t97);                                   // низ переда
const plShBk = polyline(t121, t123p, t22, t123, t14p);                  // плечо спинки с вытачкой на лопатки
const plShFr = polyline(t16, t14pp);                                    // плечо переда
const plCtrFr = polyline(t17, t371p, t36, t371, t47, t57, t97);         // средняя линия переда с вытачкой на грудь
const segWaist = segment(t411, t470);                                   // ширина по талии (вспомогательная)
const segHip = segment(t511, t570);                                     // ширина по бёдрам (вспомогательная)

// --- Линии проймы: сплайны вместо дуг (дуги плохо градуируются на больших размерах) ---
// Касательные — по книге: в точках стыка верха и низа (t332, t352) вертикальные
// (центры нижних дуг 342 и 343 лежат на одной горизонтали с ними), в нижних точках
// касания (t341, t341p) — "угол бокового шва +90°" = горизонталь (боковой шов, строка 17,
// вертикален и направлен вверх: -90° + 90° = 0°). Коэффициенты k подобраны так, чтобы
// сплайн ложился на дугу из самой книги (строки 20-22 и 41-43, 58-60): нижняя спинки — 0.36,
// нижняя переда — 0.44, верх переда — 0.37 (отклонение от книжной дуги 0.6-2 мм); верх
// спинки оставлен вашим k=0.1 (по книге подошло бы 0.45 — дуга чуть круче).
const shoulderAngleBack = seg(t123, t14p).angle1;                        // кусок плеча со стороны проймы — прямая t123-t14p (строка 37)
const chordBackUpper = seg(t14p, t332).angle1;
const sArmBkUp = splineK(t14p, t332, shoulderAngleBack + 90, chordBackUpper - 12, 0.1);
const sArmBkLw = splineK(t332, t341, chordBackUpper - 12, seg(t441, t341).angle1 + 90, 0.36);

const shoulderAngleFront = seg(t16, t14pp).angle1;
const sArmFrUp = splineK(t352, t14pp, -90, shoulderAngleFront + 90, 0.37);
const sArmFrLw = splineK(t341p, t352, seg(t441p, t341p).angle1 + 90, -90, 0.44);

// --- Детали (writePiece — аналог ЗАПИСАТЬ): контур, внутренние линии, метки, надсечки, припуски ---
// Припуски: seam_allowance (по умолчанию 1 см) и hem (4 см) можно менять; ⚠ значения по умолчанию взяты для примера. Боковые швы и вытачки по талии ещё не
// оформлены (сумму вытачек распределяет конструктор), поэтому деталь пока "заготовка".
const pieceBack = writePiece({
  name: "Спинка",
  contour: [t11, t112, reverseLine(dNeckBack), t121, t123p, t22, t123, t14p, sArmBkUp, sArmBkLw, t341, t441, t541, t941, t911, t511, t411, t21],
  inner: [[t411, t441], [t511, t541]],                    // линии талии и бёдер
  notches: [t332, t441, t541],
  grain: [point(14, 60), 90],
  allowance: seam_allowance,
  allowanceZones: [[t123p, 0, 0, t123], [t941, hem, hem, t911]],  // без припуска вдоль вытачки; подгиб низа — hem
  color: 11,
  fabric: "MAIN FABRIC",
});
const pieceFront = writePiece({
  name: "Перед",
  contour: [t14pp, t16, dNeckFr, t17, t371p, t36, t371, t47, t57, t97, t941p, t541p, t441p, t341p, sArmFrLw, sArmFrUp],
  inner: [[t47, t441p], [t57, t541p]],
  marks: [[3, 0, 1, 1, t36]],                              // крестик в центре груди
  notches: [t352, t441p, t541p],
  grain: [point(44, 70), 90],
  allowance: seam_allowance,
  allowanceZones: [[t371p, 0, 0, t371], [t97, hem, hem, t941p]],
  color: 12,
  fabric: "MAIN FABRIC",
});

// ===== РУКАВ втачной одношовный (таблица 8, строки 63.1-93; рис. 24а) =====
// Мерки рукава пока вводятся как параметры построения (в таблице типовых фигур их нет).
// ⚠ Значения по умолчанию — для фигуры 164-96-104, приблизительные: проверьте и поправьте под свои таблицы.
const arm_girth = input("arm_girth", 28);              // Т28 — обхват плеча
const wrist_girth = input("wrist_girth", 16);          // Т29 — обхват запястья
const arm_length_elbow = input("arm_length_elbow", 48.5); // Т32 — длина руки до локтя (от шейной точки по плечу)
const arm_length = input("arm_length", 74);            // Т33 — длина руки до запястья (от шейной точки по плечу)
const sleeve_cap_fit = input("sleeve_cap_fit", 0.06);  // Н — норма посадки оката, см/см: 0.03 жёсткая ткань … 0.125 шерсть
const sleeve_elbow_bulge = input("sleeve_elbow_bulge", 1); // выпуклость заднего шва на линии локтя, см (строки 91-93)

const ease_sleeve_cap = userEase("ease_sleeve_cap", { title: "Прибавка к ширине рукава по окату", pattern: "pattern_sleeve_cap", consumer: "ease_sleeve_cap", unit: "см" }) ?? 3.5;
const pattern_sleeve_cap = 0.5*arm_girth;
const ease_sleeve_cap_min = 2.5;
const ease_sleeve_cap_max = 9;
const ease_sleeve_hem = userEase("ease_sleeve_hem", { title: "Прибавка к ширине рукава внизу", pattern: "pattern_sleeve_hem", consumer: "ease_sleeve_hem", unit: "см" }) ?? 2;
const pattern_sleeve_hem = 0.5*wrist_girth;
const ease_sleeve_hem_min = 0;
const ease_sleeve_hem_max = 10;
const ease_sleeve_length = userEase("ease_sleeve_length", { title: "Прибавка к длине рукава", pattern: "pattern_sleeve_length", consumer: "ease_sleeve_length", unit: "см" }) ?? 1;
const pattern_sleeve_length = arm_length - dist(t121, t14p);
const ease_sleeve_length_min = -30;
const ease_sleeve_length_max = 6;
const sleeve_hem = userAllowance("sleeve_hem", { title: "Припуск на подгиб низа рукава" }) ?? 3;
const spec_sleeve_hem_max = 6;

// Длина проймы (строка 63.1) — по построенным линиям переда и спинки; окат длиннее на посадку (строки 63.2-63.3)
const armholeFr = sArmFrUp.length + sArmFrLw.length;
const armholeBk = sArmBkUp.length + sArmBkLw.length;
const capLenFr = (1 + sleeve_cap_fit)*armholeFr;          // ДОР переда
const capLenBk = (1 + sleeve_cap_fit)*armholeBk;          // ДОР спинки
const capLen = capLenFr + capLenBk;                       // ДОР = (1+Н)·ДП
const capHalfW = 0.5*arm_girth + ease_sleeve_cap;         // ШОР = Т57 + а71 + П (0.5·Т28 = Т57 + а71)
const capHBook = 0.885*capLen*Math.sqrt(Math.max(0.0001, 0.25 - Math.pow(capHalfW/capLen, 2)));  // ВОР по книге (для симметричного оката)
// Перед и спинка проймы разной длины, поэтому окат несимметричен: ширина оката 2·ШОР делится на переднюю и заднюю
// части так, чтобы кривые в (1+e) раз длиннее хорд (e взято из книжной высоты), а высота оката общая.
const capE = 0.5*capLen/Math.sqrt(capHalfW*capHalfW + capHBook*capHBook) - 1;
const chordFr = capLenFr/(1 + capE);
const chordBk = capLenBk/(1 + capE);
const capWidthFr = Math.max(0.2*capHalfW, Math.min(1.8*capHalfW, capHalfW - (chordBk*chordBk - chordFr*chordFr)/(4*capHalfW)));
const capWidthBk = 2*capHalfW - capWidthFr;
const capH = Math.sqrt(Math.max(0.01, chordFr*chordFr - capWidthFr*capWidthFr));       // ВОР

const sx = t37.x + 25 + capHalfW;                         // рукав рисуем правее переда
const s0 = point(sx, 0);                                  // верх оката
const sUf = point(sx - capWidthFr, capH);                 // низ оката, перед (слева)
const sUb = point(sx + capWidthBk, capH);                 // низ оката, спинка (справа)
// Каждая половина оката — два сплайна через точку перегиба I (середина хорды, сдвинутая наружу на d).
// d подбирается делением пополам так, чтобы длина половины была ровно (1+Н)·длина проймы (строки 63.2-63.3).
// Касательные: у верха — горизонталь, в I — по хорде, у низа — чуть положе хорды (небольшая вогнутость у подмышки).
function capHalf(sign, targetLen) {
  const U = sign < 0 ? sUf : sUb;
  const ch = seg(s0, U);
  const dirx = (U.x - s0.x)/ch.length, diry = (U.y - s0.y)/ch.length;
  const nx = sign < 0 ? -diry : diry, ny = sign < 0 ? dirx : -dirx;       // нормаль наружу
  const mx = (s0.x + U.x)/2, my = (s0.y + U.y)/2;
  const aChord = ch.angle1;
  const build = (d) => {
    const I = point(mx + nx*d, my + ny*d);
    const A = splineK(s0, I, sign < 0 ? 180 : 0, aChord, 0.6);
    const B = splineK(I, U, aChord, aChord + (sign < 0 ? 14 : -14), 0.6);
    return { I, A, B, U, len: A.length + B.length };
  };
  let lo = -4, hi = 12;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi)/2; if (build(mid).len < targetLen) lo = mid; else hi = mid; }
  return build((lo + hi)/2);
}
const capFr = capHalf(-1, capLenFr);
const capBk = capHalf(1, capLenBk);
const sIf = capFr.I;
const sIb = capBk.I;
const capFrA = capFr.A;
const capFrB = capFr.B;
const capBkA = capBk.A;
const capBkB = capBk.B;

const shoulderLen = dist(t121, t14p);
const sleeveLen = arm_length - shoulderLen + ease_sleeve_length;           // строка 88
const elbowLen = Math.min(arm_length_elbow - shoulderLen + ease_sleeve_length, 0.7*sleeveLen);  // строка 89
const hemHalf = 0.5*wrist_girth + ease_sleeve_hem;                         // строка 90
const sHf = point(sx - hemHalf, sleeveLen);
const sHb = point(sx + hemHalf, sleeveLen);
const backEdgeAngle = seg(sUb, sHb).angle1;
const elbowX = sUb.x + (sHb.x - sUb.x)*(elbowLen - capH)/(sleeveLen - capH);
const sEb = point(elbowX + sleeve_elbow_bulge, elbowLen);                  // выпуклость заднего шва на локте
const sleeveBack1 = splineK(sUb, sEb, backEdgeAngle, backEdgeAngle, 0.33);
const sleeveBack2 = splineK(sEb, sHb, backEdgeAngle, backEdgeAngle, 0.33);

const pieceSleeve = writePiece({
  name: "Рукав",
  contour: [capBkA, capBkB, sleeveBack1, sleeveBack2, segment(sHb, sHf), segment(sHf, sUf), reverseLine(capFrB), reverseLine(capFrA)],
  inner: [[sUf, sUb], [point(sx, 0), point(sx, sleeveLen)]],   // линия ширины оката и ось рукава
  notches: [s0, sUf, sUb],
  grain: [point(sx, 0.35*sleeveLen), 90],
  allowance: seam_allowance,
  allowanceZones: [[sHb, sleeve_hem, sleeve_hem, sHf]],
  color: 13,
  fabric: "MAIN FABRIC",
});

// --- Размеры готового изделия (spec): считаются по построению, покупатель их видит, но не меняет ---
spec("bust_width", "Обхват изделия по линии груди", 2*t37.x, "см");
spec("waist_width", "Ширина изделия по линии талии (до вытачек)", 2*(t470.x - t411.x), "см");
spec("hip_width", "Обхват изделия по линии бёдер", 2*(t570.x - t511.x), "см");
spec("back_length", "Длина изделия по спинке", t91.y - t11.y, "см");
spec("shoulder_width", "Ширина плеча (спинка)", dist(t121, t14p), "см");
spec("armhole_length", "Длина проймы", armholeFr + armholeBk, "см");
spec("sleeve_cap_length", "Длина оката рукава", capLen, "см");
spec("sleeve_cap_height", "Высота оката рукава", capH, "см");
spec("sleeve_width", "Ширина рукава по линии оката", 2*capHalfW, "см");
spec("sleeve_hem_width", "Ширина рукава внизу", 2*hemHalf, "см");
spec("sleeve_length", "Длина рукава", sleeveLen, "см");
`;

const STARTER_SCRIPT = `// Пишете как в ваших .rb/.ALG файлах, но на JS-синтаксисе.
// Каждая "const имя = ..." становится видимой точкой/линией на чертеже.
// Мерки доступны как M.rz7, M.rz13 и т.д. Операторы — без префикса.

const a0 = point(0, 0);
const t = point(a0.x, a0.y + M.rz40);  // уровень талии
const b = point(t.x, t.y + 19);         // уровень бёдер (упрощённо, для примера)
const g1 = point(a0.x + 0.33*M.rz13 + 1, a0.y); // ширина ростка (пример)

const shoulder = segment(a0, g1);
const side = segment(a0, b);
`;

/**
 * Манишка для вязальной машины (Brother KH910 + KR850, 200 игл).
 * Связана по этой схеме: 176 игл (88-88); резинка 2×2 через 1 (промышленная) — 72 ряда,
 * затем пресс с разбором — 60 рядов на плотности 6–6.
 * Ширина — параметр «Ширина, игл» (176); сантиметры — по плотности образца.
 */
const MANISHKA_SCRIPT = `// Встроенная версия: 8
// Манишка: 176 игл (88-88), резинка 2×2 через 1 — 72 ряда, пресс с разбором — 60 рядов.
// Плотность по образцу: 28 п. × 40 р. на 10 см — поменяйте цифры, если образец другой.
const stsPer10 = 28;
const rowsPer10 = 40;
const widthNeedles = ROUND(input("Ширина, игл", 176));                  // 88-88 = 176
const widthCm = widthNeedles * 10 / stsPer10;
const ribRows = 72;                        // резинка 2×2 через 1 (промышленная)
const ribCm = ribRows * 10 / rowsPer10;
const pressRows = 60;                      // пресс с разбором
const pressCm = pressRows * 10 / rowsPer10;

// Примечание: пряжа — белорусская п/ш 1600 м/100 г, 3 нити.
// Примечание: резинка 2×2 через 1 (промышленная) — 72 ряда: с 5–5, каждые 10 рядов — увеличить цифру плотности на одно деление (на обеих фонтурах); с 30-го ряда 6–6, дальше без изменений.
// Примечание: пресс с разбором — 60 рядов на плотности 6–6; основная фонтура: 5 п. в работе / 1 выкл.
// Примечание: на месте пропуска на передней фонтуре: 2 п. в работе / 4 выкл.

const rib = writePiece({
  name: "Манишка: резинка 2×2",
  contour: [point(0, 0), point(widthCm, 0), point(widthCm, ribCm), point(0, ribCm)],
  inner: [[point(widthCm / 2, 0), point(widthCm / 2, ribCm)]],
  grain: [point(widthCm / 2, ribCm / 2), 90],
});

const press = writePiece({
  name: "Манишка: пресс с разбором",
  contour: [point(0, 0), point(widthCm, 0), point(widthCm, pressCm), point(0, pressCm)],
  inner: [[point(widthCm / 2, 0), point(widthCm / 2, pressCm)]],
  grain: [point(widthCm / 2, pressCm / 2), 90],
});

spec("manishka_needles", "Ширина, игл", widthNeedles, "игл");
spec("manishka_width", "Ширина, см", widthCm, "см");
spec("manishka_rib_rows", "Резинка 2×2, рядов", ribRows, "р.");
spec("manishka_rib", "Резинка 2×2", ribCm, "см");
spec("manishka_press_rows", "Пресс, рядов", pressRows, "р.");
spec("manishka_press", "Пресс по рисунку", pressCm, "см");
`;

/** Версия встроенной манишки: при повышении сохранённая копия заменяется новой редакцией. */
const MANISHKA_VERSION = 8;
function manishkaScriptVersion(script: string): number {
  const m = script.match(/Встроенная версия:\s*(\d+)/);
  return m ? Number(m[1]) : 0;
}

interface OperatorDoc {
  name: string;
  description: string;
  /** base=null → оператор вставляется как есть (выражение), без "const имя = ". */
  varBase: string | null;
  /** Необязательный суффикс после номера (например "s" для зеркальных точек: t1s, t2s... — как в Leko была приписка к имени при симметрии). */
  varSuffix?: string;
  template: (varName: string) => string;
}

const OPERATOR_DOCS: OperatorDoc[] = [
  { name: "point", varBase: "t", description: "Точка по двум координатам (x, y).", template: (v) => `const ${v} = point(0, 0);` },
  { name: "segment", varBase: "seg", description: "Отрезок между двумя точками. Поля: .p1, .p2, .angle1 (угол от p1 к p2), .angle2 (направление в конце, у отрезка = angle1), .length.", template: (v) => `const ${v} = segment(t1, t2);` },
  { name: "seg", varBase: "seg", description: "То же, что segment — короткая запись для разового использования, напр. seg(a,b).length.", template: (v) => `const ${v} = seg(t1, t2);` },
  { name: "dist", varBase: "len", description: "Расстояние между двумя точками (просто число).", template: (v) => `const ${v} = dist(t1, t2);` },
  { name: "arc", varBase: "d", description: "Дуга: центр, радиус, начальный и конечный угол в градусах.", template: (v) => `const ${v} = arc(tCenter, radius, 0, 90);` },
  { name: "polyline", varBase: "pl", description: "Ломаная — объединяет точки/отрезки/дуги в одну непрерывную линию.", template: (v) => `const ${v} = polyline(t1, t2, t3);` },
  { name: "splineK", varBase: "s", description: "Плавная кривая через 2 точки с углами касательных на концах и коэффициентом выпуклости k (0 = прямая).", template: (v) => `const ${v} = splineK(t1, t2, 0, 90, 1);` },
  { name: "splineKK", varBase: "s", description: "Как splineK, но с отдельным коэффициентом асимметрии k2 (k2=1 — то же самое, что splineK).", template: (v) => `const ${v} = splineKK(t1, t2, 0, 90, 1, 1);` },
  { name: "reverseLine", varBase: "rev", description: "Разворачивает направление линии (как знак \"-\" перед линией в Leko).", template: (v) => `const ${v} = reverseLine(line);` },
  { name: "layOff", varBase: "t", description: "От точки под углом (°) отложить расстояние — новая точка. Можно и цепочкой: layOff(t, [[angle1,d1],[angle2,d2]]).", template: (v) => `const ${v} = layOff(t1, 0, 10);` },
  { name: "layOffAlong", varBase: "t", description: "Отложить расстояние вдоль дуги/сплайна/ломаной (от начала).", template: (v) => `const ${v} = layOffAlong(line, 5);` },
  { name: "split", varBase: "sp", description: "Делит линию точкой на заданном расстоянии от начала. Возвращает {point, part1, part2}.", template: (v) => `const ${v} = split(line, 5);` },
  { name: "splitByDirection", varBase: "sp", description: "Делит линию точкой пересечения с направлением (точка + угол).", template: (v) => `const ${v} = splitByDirection(line, t1, 90);` },
  { name: "canSplitByDirection", varBase: "can", description: "Проверка \"получится ли разделить\" направлением, без самого деления (для if/else).", template: (v) => `const ${v} = canSplitByDirection(line, t1, 90);` },
  { name: "intersect", varBase: "t", description: "Пересечение двух линий (отрезок/дуга/ломаная) как геометрических объектов.", template: (v) => `const ${v} = intersect(line1, line2);` },
  { name: "intersectDirections", varBase: "t", description: "Пересечение двух направлений: точка+угол и точка+угол.", template: (v) => `const ${v} = intersectDirections(t1, 0, t2, 90);` },
  { name: "intersectCircles", varBase: "t", description: "Пересечение двух окружностей. Последний параметр (1 или -1) выбирает одну из двух точек.", template: (v) => `const ${v} = intersectCircles(tC1, r1, tC2, r2, 1);` },
  { name: "intersectCircleDirection", varBase: "t", description: "Пересечение окружности и направления. Последний параметр (1 или -1) выбирает точку.", template: (v) => `const ${v} = intersectCircleDirection(tC1, r1, t1, 0, 1);` },
  { name: "filletArc", varBase: "d", description: "Дуга заданного радиуса, плавно сопрягающая две линии (точка+угол, точка+угол, радиус).", template: (v) => `const ${v} = filletArc(t1, 0, t2, 90, 5);` },
  { name: "mirror", varBase: "t", varSuffix: "s", description: "Осевая симметрия списка точек относительно отрезка (оси). Имя результата получает суффикс \"s\" (t1 → t1s), как в Leko при зеркальном отражении.", template: (v) => `const [${v}] = mirror([t1], axisSegment);` },
  { name: "mirrorPoint", varBase: "t", varSuffix: "s", description: "Центральная симметрия списка точек относительно точки. Имя результата получает суффикс \"s\" (t1 → t1s), как в Leko при зеркальном отражении.", template: (v) => `const [${v}] = mirrorPoint([t1], tCenter);` },
  { name: "translate", varBase: "t", description: "Параллельный перенос списка точек на вектор (отрезок или точка).", template: (v) => `const [${v}] = translate([t1], vector);` },
  { name: "rotate", varBase: "t", description: "Поворот списка точек вокруг центра на угол (°).", template: (v) => `const [${v}] = rotate([t1], tCenter, 90);` },
  { name: "sizeFn", varBase: "k", description: "Табличная линейная интерполяция по размеру (с экстраполяцией за краями таблицы).", template: (v) => `const ${v} = sizeFn(M.rz16, [[80, 0.01], [100, 0.05]]);` },
  { name: "equal", varBase: null, description: "Сравнение \"равно\" (округляет оба числа до целого, как в Leko).", template: () => `equal(a, b)` },
  { name: "greater", varBase: null, description: "Сравнение \"больше\" (без округления).", template: () => `greater(a, b)` },
  { name: "less", varBase: null, description: "Сравнение \"меньше\" (без округления).", template: () => `less(a, b)` },
  { name: "greaterR", varBase: null, description: "Сравнение \"больше\" с округлением до целого.", template: () => `greaterR(a, b)` },
  { name: "lessR", varBase: null, description: "Сравнение \"меньше\" с округлением до целого.", template: () => `lessR(a, b)` },
  { name: "angleAt", varBase: "ang", description: "Угол при вершине tB треугольника tA-tB-tC, в градусах.", template: (v) => `const ${v} = angleAt(tA, tB, tC);` },
  { name: "exists", varBase: null, description: "Проверка, что значение задано (не undefined). Параметр нужно объявить заранее как let.", template: () => `exists(par)` },
  { name: "fit", varBase: "fitted", description: "Переносит/поворачивает/масштабирует фигуру так, чтобы её 2 опорные точки легли на 2 целевые точки.", template: (v) => `const ${v} = fit(shape, tShape1, tShape2, tTarget1, tTarget2);` },
  { name: "label", varBase: "lbl", description: "Внутренняя метка на лекале: центр, тип (1=отрезок, 2=прямоугольник, 3=крестик, 4=Т, 5=крестовина, 6=уголок, 7=треугольник, 8=Н), угол, длина, ширина.", template: (v) => `const ${v} = label(tCenter, 2, 0, 2, 1);` },
  { name: "userInputs", varBase: null, description: "Пометка: какие мерки и прибавки показывать пользователю (остальные видит только конструктор). Ключи — как в M и P: мерки rz13, rz40…, прибавки PK_31_33, P_511_570… Галочки во вкладке «Мерки и прибавки» правят этот же оператор.", template: () => `userInputs(["rz13", "rz18", "rz19", "P_511_570"]);` },
  { name: "writePiece", varBase: "piece", description: "Записать деталь (как ЗАПИСАТЬ в Leko): контур, внутренние линии, метки, надсечки, долевая, припуски на швы — общий и по участкам. Направление контура не важно; линию в обратную сторону — reverseLine(линия). Можно вызывать и без присваивания.", template: (v) => `const ${v} = writePiece({\n  name: "DETAIL",\n  contour: [t1, t2, t3],\n  inner: [[t1, t3]],\n  marks: [[2, 0, 2, 1, t2]],\n  notches: [t2],\n  grain: [t1, 90],\n  allowance: 1,\n  allowanceZones: [[t1, 4, 4, t2]],\n  color: 11,\n});` },
  { name: "outline", varBase: "out", description: "Собирает готовый контур в замкнутую линию для отрисовки отдельно от вспомогательных построений.", template: (v) => `const ${v} = outline("имя", t1, t2, t3);` },
  { name: "ABS", varBase: null, description: "Модуль (абсолютное значение) числа.", template: () => `ABS(x)` },
  { name: "ATAN", varBase: null, description: "Арктангенс, результат в градусах.", template: () => `ATAN(x)` },
  { name: "COS", varBase: null, description: "Косинус угла, заданного в градусах.", template: () => `COS(angle)` },
  { name: "SIN", varBase: null, description: "Синус угла, заданного в градусах.", template: () => `SIN(angle)` },
  { name: "EXP", varBase: null, description: "Экспонента.", template: () => `EXP(x)` },
  { name: "LN", varBase: null, description: "Натуральный логарифм.", template: () => `LN(x)` },
  { name: "ROUND", varBase: null, description: "Округление до ближайшего целого.", template: () => `ROUND(x)` },
  { name: "SQRT", varBase: null, description: "Квадратный корень.", template: () => `SQRT(x)` },
  { name: "SQR", varBase: null, description: "Квадрат числа.", template: () => `SQR(x)` },
  { name: "TRUNC", varBase: null, description: "Отбрасывание дробной части.", template: () => `TRUNC(x)` },
];

const OP_DESCRIPTIONS: Record<string, string> = Object.fromEntries(OPERATOR_DOCS.map((o) => [o.name, o.description]));

/** Подбирает свободное имя переменной вида base+номер(+suffix), которого ещё нет в тексте скрипта. */
function freeVarName(base: string, script: string, suffix = ""): string {
  let n = 1;
  while (new RegExp(`\\b${base}${n}${suffix}\\b`).test(script)) n++;
  return `${base}${n}${suffix}`;
}

/** Что за объект — для подписи в выпадающем списке совпавших элементов. */
function kindOfVar(v: unknown): string {
  if (typeof v === "number") return "число";
  if (!v || typeof v !== "object") return "значение";
  const o = v as Record<string, unknown>;
  if (o.kind === "piece") return "деталь";
  if ("center" in o && "radius" in o) return "дуга";
  if (Array.isArray(o.points)) return "ломаная/сплайн";
  if ("p1" in o && "p2" in o) return "отрезок";
  if (typeof o.x === "number" && typeof o.y === "number") return "точка";
  return "значение";
}

/** Границы [начало, конец) строки с номером lineIndex (считая с 0) в тексте. */
function lineBounds(text: string, lineIndex: number): [number, number] {
  const lines = text.split("\n");
  let start = 0;
  for (let i = 0; i < lineIndex; i++) start += lines[i].length + 1; // +1 за "\n"
  const end = start + (lines[lineIndex]?.length ?? 0);
  return [start, end];
}

/** Номер строки (с 0), на которой стоит курсор, по смещению символа в тексте. */
function lineAtOffset(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length - 1;
}

// Типовые фигуры для градации: женщины ОСТ (полнотные группы) + дети и мужчины по ГОСТ.
// У детей и мужчин обхват груди лежит в chest, у женщин — в bust.
const GRADING_GROUPS: { key: string; title: string; figures: { gid: string; id: string; height: number; bust: number }[] }[] = [
  ...STANDARD_FIGURE_GROUPS.map((g) => ({ key: "w" + g.group, title: g.title, figures: g.figures.map((f) => ({ gid: `w:${f.id}`, id: f.id, height: f.height, bust: f.bust })) })),
  { key: "boys", title: "Мальчики (ГОСТ 17917-86)", figures: BOY_FIGURES.map((f) => ({ gid: `b:${f.id}`, id: f.id, height: f.height, bust: f.chest })) },
  { key: "girls", title: "Девочки (ГОСТ 17916-86)", figures: GIRL_FIGURES.map((f) => ({ gid: `g:${f.id}`, id: f.id, height: f.height, bust: f.chest })) },
  { key: "men", title: "Мужчины (ГОСТ 17521-72)", figures: MEN_FIGURES.map((f) => ({ gid: `m:${f.id}`, id: f.id, height: f.height, bust: f.chest })) },
];

export default function App() {
  const [tab, setTab] = useState<"script" | "measurements" | "catalog" | "models" | "knitting">("script");
  const [catalogCraft, setCatalogCraft] = useState<"sew" | "knit">("sew");
  const [modelsCraft, setModelsCraft] = useState<"sew" | "knit">("sew");
  const [M, setM] = useState<Measurements>({ ...DEFAULT_MEASUREMENTS_W_164_96_104 });
  // В какой форме заданы обхваты (полные / половины) и рост с обхватом груди (рз_1, рз_16) — построения из Leko умеют различать форму
  const [girths, setGirths] = useState<"full" | "half">("full");
  const [body, setBody] = useState<{ height: number; bust: number }>({ height: 164, bust: 96 });
  const runBase = useMemo(() => ({ girths, height: body.height, bust: girths === "half" ? body.bust / 2 : body.bust }), [girths, body]);
  const [P, setP] = useState<Eases>({ ...DEFAULT_EASES });

  // --- Построения (несколько именованных скриптов; хранятся в IndexedDB браузера, лёгкая копия — в localStorage) ---
  const dedupeByFileStatic = (list: SavedConstruction[]) => list.filter((c, i) => !c.repoFile || list.findIndex((x) => x.repoFile?.toLowerCase() === c.repoFile!.toLowerCase()) === i);
  /** Устаревшие редакции встроенной манишки (без номера версии) заменяем текущей. */
  const upgradeManishka = (list: SavedConstruction[]) => list.map((c) =>
    c.id === MANISHKA_BUILTIN_ID && manishkaScriptVersion(c.script) < MANISHKA_VERSION ? { ...c, script: MANISHKA_SCRIPT } : c);
  const [constructions, setConstructions] = useState<SavedConstruction[]>(() => {
    const saved = loadConstructions();
    const emkoBuiltin: SavedConstruction = { id: EMKO_BUILTIN_ID, name: "ЕМКО СЭВ — платье", script: EMKO_DRESS_SCRIPT };
    // свитшот добавляется в список один раз (если удалить — не вернётся)
    const sweat: SavedConstruction = { id: SWEAT_BUILTIN_ID, name: "Свитшот женский (WSW210, из Leko)", script: SWEATSHIRT_SCRIPT };
    // манишка для вязальной машины — тоже один раз
    const manishka: SavedConstruction = { id: MANISHKA_BUILTIN_ID, name: "Манишка (вязальная машина)", script: MANISHKA_SCRIPT };
    let seeded = false, manishkaSeeded = false, emkoSeeded = false;
    try {
      seeded = localStorage.getItem("stroykroy.sweatSeeded2") === "1";
      manishkaSeeded = localStorage.getItem(MANISHKA_SEEDED_KEY) === "1";
      emkoSeeded = localStorage.getItem(EMKO_SEEDED_KEY) === "1";
    } catch { /* без хранилища — просто добавим */ }
    const extra = [
      // встроенное платье ЕМКО добавляем один раз: удалил — не возвращается (как свитшот и манишка)
      ...(emkoSeeded || saved.some((c) => c.id === EMKO_BUILTIN_ID) ? [] : [emkoBuiltin]),
      ...(seeded || saved.some((c) => c.id === SWEAT_BUILTIN_ID) ? [] : [sweat]),
      ...(manishkaSeeded || saved.some((c) => c.id === MANISHKA_BUILTIN_ID) ? [] : [manishka]),
    ];
    if (saved.length === 0) return [...extra, createConstruction("Новое построение", STARTER_SCRIPT)];
    return dedupeByFileStatic(upgradeManishka([...saved, ...extra]));
  });
  const [currentId, setCurrentId] = useState<string>(() => {
    const saved = loadConstructions();
    const selected = loadSelectedId();
    if (selected && saved.some((c) => c.id === selected)) return selected;
    return saved.length > 0 ? saved[0].id : constructions[0].id;
  });
  const current = constructions.find((c) => c.id === currentId) ?? constructions[0];

  // При входе в «Каталог»/«Модели» показываем тип текущего изделия,
  // чтобы вязаная манишка не открывалась на вкладке «Швейные».
  useEffect(() => {
    if (!current) return;
    if (tab === "catalog") setCatalogCraft(craftOf(current));
    if (tab === "models") setModelsCraft(craftOf(current));
  }, [tab, current?.id, current?.craft]);
  // значения прибавок ease_* и припусков (hem…), которые задал пользователь, — отдельно для каждого построения
  const [easeV, setEaseV] = useState<Record<string, Record<string, number>>>({});
  const [allowV, setAllowV] = useState<Record<string, Record<string, number>>>({});
  const runSettings = useMemo(() => ({ ...runBase, easeValues: easeV[current.id] ?? {}, allowanceValues: allowV[current.id] ?? {} }), [runBase, easeV, allowV, current.id]);
  const script = current.script;

  // Двойники одного файла (бывали при пакетной загрузке): оставляем тот, на который ссылаются основы, иначе первый
  function dedupeByFile(list: SavedConstruction[]): SavedConstruction[] {
    const used = new Set(list.flatMap((c) => [...Object.values(c.attached ?? {}), ...(c.extra ?? [])]));
    const keep = new Map<string, SavedConstruction>();
    for (const c of list) {
      if (!c.repoFile) continue;
      const k = c.repoFile.toLowerCase(), was = keep.get(k);
      if (!was || (!used.has(was.id) && used.has(c.id))) keep.set(k, was && !c.script ? { ...c, script: was.script, source: was.source, rb: was.rb } : c);
    }
    return list.filter((c) => !c.repoFile || keep.get(c.repoFile.toLowerCase())?.id === c.id);
  }
  // Полный список (с текстами построений) — из IndexedDB; пока он не прочитан, ничего не сохраняем, чтобы не затереть его лёгкой копией
  const [storeReady, setStoreReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadConstructionsFull().then((full) => {
      if (!alive) return;
      if (full && full.length) {
        setConstructions((cur) => {
          // то, что за это время уже перечитано из папки (есть текст), главнее сохранённого —
          // но витрину, фото, рисунок и настройки, которые задал человек, у сохранённой копии забираем
          const fresh = new Map(cur.filter((c) => c.script).map((c) => [c.repoFile ?? c.id, c]));
          const META = ["name", "shop", "photos", "sketch", "shownValues", "allowed", "required", "attached", "extra", "suppressed", "noLinks", "section", "category"] as const;
          const withMeta = (f: SavedConstruction, saved: SavedConstruction): SavedConstruction => {
            const out: SavedConstruction = { ...f };
            for (const k of META) if (saved[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = saved[k];
            return out;
          };
          const out = full.map((c) => { const f = fresh.get(c.repoFile ?? c.id); return f ? withMeta(f, c) : c; });
          const have = new Set(out.map((c) => c.repoFile ?? c.id));
          for (const c of cur) if (!have.has(c.repoFile ?? c.id) && c.script) out.push(c);
          return upgradeManishka(dedupeByFile(out));
        });
      }
      setStoreReady(true);
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!storeReady) return; saveConstructions(constructions); try { localStorage.setItem("stroykroy.sweatSeeded2", "1"); localStorage.setItem(MANISHKA_SEEDED_KEY, "1"); localStorage.setItem(EMKO_SEEDED_KEY, "1"); } catch { /* ok */ } }, [constructions, storeReady]);
  useEffect(() => { saveSelectedId(currentId); }, [currentId]);
  // Рисунок из базы (images/<код>.png) подхватывается при открытии алгоритма, если своего рисунка
  // в браузере ещё нет: так рисунок «ездит» вместе с алгоритмом через git.
  useEffect(() => {
    if (!storeReady || !current) return;
    const code = current.repoFile ? current.repoFile.replace(/^.*\//, "").replace(/\.(rb|alg)$/i, "") : current.name;
    if (!code || current.sketch?.src) return;
    let alive = true;
    const read = async (name: string): Promise<{ src: string; w: number; h: number } | null> => {
      try {
        const r = await fetch("/__watch/image?name=" + encodeURIComponent(name));
        if (!r.ok) return null;
        const blob = await r.blob();
        const src: string = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
        const d = await new Promise<{ w: number; h: number }>((res) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res({ w: 0, h: 0 }); im.src = src; });
        return { src, w: d.w, h: d.h };
      } catch { return null; }
    };
    void (async () => {
      const front = await read(code);
      if (!alive || !front) return;
      const back = await read(code + "-back");
      setConstructions((prev) => prev.map((c) => {
        if (c.id !== current.id || (c.sketch && c.sketch.src)) return c;
        const sk = { ...(c.sketch ?? {}), src: front.src, w: front.w, h: front.h };
        if (back) sk.back = { ...(c.sketch?.back ?? {}), src: back.src, w: back.w, h: back.h } as never;
        return { ...c, sketch: sk };
      }));
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, storeReady]);

  function setScript(next: string) {
    setConstructions((prev) => prev.map((c) => (c.id === currentId ? { ...c, script: next } : c)));
  }
  /**
   * Правка диапазона прибавки (ease_x_min / ease_x_max) прямо из окна «Переменные».
   * Меняем правую часть присваивания в тексте построения (JS-скрипт) и в исходнике (.rb),
   * чтобы значение не откатилось при повторном чтении из папки. false — такой строки нет.
   */
  function setEaseRange(easeKey: string, which: "min" | "max", rhs: string): boolean {
    const key = `${easeKey}_${which}`;
    const test = new RegExp(`(^|[\\s;])${key}\\s*=`, "m");
    const hit = (txt?: string) => !!txt && test.test(txt);
    const replaceAll = (txt: string) => txt.replace(new RegExp(`(${key}\\s*=\\s*)([^;\\n]+)`, "g"), (_m, p1: string) => `${p1}${rhs}`);
    // проверяем синхронно: setConstructions может выполниться уже после возврата
    if (!hit(current.script) && !hit(current.source)) return false;
    setConstructions((prev) => prev.map((c) => {
      if (c.id !== currentId) return c;
      const nextScript = hit(c.script) ? replaceAll(c.script) : c.script;
      const nextSource = hit(c.source) ? replaceAll(c.source!) : c.source;
      if (nextScript === c.script && nextSource === c.source) return c;
      return { ...c, script: nextScript, source: nextSource };
    }));
    return true;
  }
  function insertOperator(op: OperatorDoc) {
    const varName = op.varBase ? freeVarName(op.varBase, script, op.varSuffix ?? "") : "";
    const line = op.template(varName);
    // Вставляем новой строкой ниже той, где стоит курсор (если курсор не ставили — в конец кода).
    const caret = caretRef.current;
    let at = script.length;
    if (caret !== null && caret <= script.length) { const e = script.indexOf("\n", caret); at = e < 0 ? script.length : e; }
    pendingSelect.current = { start: at + 1, end: at + 1 + line.length };
    setScript(script.slice(0, at) + "\n" + line + script.slice(at));
  }
  function addConstruction() {
    const name = window.prompt("Название нового построения (например, имя модели):", "Новое построение");
    if (!name) return;
    const c = createConstruction(name, STARTER_SCRIPT);
    c.craft = craftOf(current);
    setConstructions((prev) => [...prev, c]);
    setCurrentId(c.id);
  }
  const [showLinks, setShowLinks] = useState(false);
  // Загрузка ALG как элемента для схемы связей: создаёт элемент и подключает его к owner (новой связью или вместо элемента существующей)
  async function uploadLinkedElement(file: File, ownerId: string, linkId?: string) {
    try {
      const text = leko.decodeAlg(new Uint8Array(await file.arrayBuffer()));
      const res = leko.algToScript(text, { title: file.name, inputsAsConstants: true });
      const k = guessKind(file.name);
      const c = createConstruction(file.name.replace(/\.alg$/i, ""), res.script);
      c.source = text;
      c.kind = k === "base" ? "other" : k;
      c.name = `${KIND_TITLES[c.kind]} ${c.name}`; // «Манжета MCF002» — по-русски; переименовать можно в схеме связей
      setConstructions((prev) => {
        const next = [...prev, c];
        return next.map((x) => {
          if (x.id !== ownerId) return x;
          const cur = linksOf(prev, x);
          if (linkId) return { ...x, links: cur.map((l) => (l.id === linkId ? { ...l, element: c.id } : l)) };
          return { ...x, links: [...cur, { id: "l" + Math.random().toString(36).slice(2, 8), option: "", values: [], element: c.id }] };
        });
      });
      showNotice(`«${c.name}» загружен как «${KIND_TITLES[c.kind ?? "other"]}» и подключён. Условие (опция и значения) можно задать позже в схеме связей; пока элемент подключён всегда.`);
    } catch (e) {
      alert("Не удалось перевести файл: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  // Опции, которые объявляет скрипт (для выбора условия связи)
  function linkOptionsOf(c: SavedConstruction) {
    try {
      const r = leko.runLekoScript(c.script, M, P, {}, {}, runSettings);
      return r.inputs.filter((i) => i.option).map((i) => ({ name: i.name, title: i.title ?? i.name, values: i.values }));
    } catch { return []; }
  }
  const importModeRef = useRef<"ready" | "constructor" | undefined>(undefined);
  const algInputRef = useRef<HTMLInputElement | null>(null);
  async function importAlg(file: File, forceMode?: "ready" | "constructor") {
    try {
      const text = leko.decodeAlg(new Uint8Array(await file.arrayBuffer()));
      const res = leko.algToScript(text, { title: file.name, inputsAsConstants: true });
      const c = createConstruction(file.name.replace(/\.alg$/i, ""), res.script);
      c.source = text;
      const kind = forceMode ? "base" : guessKind(file.name);
      if (forceMode) c.mode = forceMode;
      if (kind !== "base") c.kind = kind;
      setConstructions((prev) => {
        const next = [...prev, c];
        if (kind === "base" || !ELEMENT_ROLES.some((r) => r.kind === kind)) return next; // манжеты, карманы, пояса подключаются через «Связи»
        // новый элемент сразу подключаем к основе: к текущей, если это основа, иначе к первой
        const target = (current.kind ?? "base") === "base" ? current.id : (prev.find((x) => (x.kind ?? "base") === "base")?.id ?? "");
        return next.map((x) => (x.id === target ? { ...x, attached: { ...(x.attached ?? {}), [kind]: c.id } } : x));
      });
      setCurrentId(c.id);
      setTab("script");
      if (forceMode === "ready") showNotice(`Готовое изделие «${c.name}» загружено. Укажите раздел и категорию: вкладка «Скрипт» → «В каталоге».`);
      else showNotice(`Файл ${file.name} переведён на наш язык (${res.stats.statements} операторов, записей деталей: ${res.stats.pieces}; при выбранных параметрах строится меньше).` + (res.warnings.length ? ` Замечаний: ${res.warnings.length} — они в начале кода.` : ""));
    } catch (e) {
      alert("Не удалось перевести файл: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  // «Папка VS Code»: свежий .alg из папки (Ctrl+S в VS Code) заменяет текст построения с тем же именем или создаёт новое
  // Переключение на построение из папки VS Code: запоминаем желаемое и добиваем после того, как список построений обновился
  const wantRef = useRef<string | null>(null);
  function requestSwitch(id: string) { wantRef.current = id; setCurrentId(id); }
  useEffect(() => {
    const w = wantRef.current;
    if (!w || !constructions.some((c) => c.id === w)) return;
    if (currentId !== w) setCurrentId(w); else wantRef.current = null;
  }, [constructions, currentId]);
  // изделия, настройки которых взяты из каталог.txt: в блоке «В каталоге» они показываются только для просмотра
  const [catalogCodes, setCatalogCodes] = useState<string[]>([]);
  const constructionsRef = useRef(constructions);
  constructionsRef.current = constructions;
  function applyWatchedAlg(fileName: string, text: string, switchTo: boolean, ready?: leko.AlgImportResult, rbInfo?: { dir: string; segments: leko.RbSegment[] }): string {
    const rb = rbInfo && ready?.lineMap ? { dir: rbInfo.dir, segments: rbInfo.segments, lineMap: ready.lineMap, text: (rbInfo as { text?: string }).text } : undefined;
    const res = ready ?? leko.algToScript(text, { title: fileName, inputsAsConstants: true });
    const base = fileName.replace(/\.(alg|rb)$/i, "");
    const up = (x: string) => x.trim().toUpperCase();
    const list = constructionsRef.current;
    const ex = list.find((c) => c.repoFile === fileName) ?? list.find((c) => up(c.name) === up(base) || up(c.name).endsWith(" " + up(base)));
    const warn = res.warnings.length ? `, замечаний: ${res.warnings.length}` : "";
    if (ex) {
      // у файла-элемента (рукав и т. п.) вид мог остаться «основа» — определяем по коду, чтобы его находил каталог.txt
      const gk = guessKind(fileName);
      const fixKind = !ex.kind && gk !== "base" ? { kind: gk } : {};
      setConstructions((prev) => prev.map((c) => (c.id === ex.id ? { ...c, ...fixKind, script: res.script, source: text, repoFile: fileName, rb } : c)));
      if (switchTo) requestSwitch(ex.id);
      return `обновлено построение «${ex.name}» (операторов ${res.stats.statements}, деталей ${res.stats.pieces}${warn})`;
    }
    const kind = guessKind(fileName);
    const c = createConstruction(kind === "base" ? base : `${KIND_TITLES[kind]} ${base}`, res.script);
    c.source = text; c.repoFile = fileName; c.rb = rb;
    if (kind !== "base") c.kind = kind;
    // при пакетной загрузке список в ref может отстать от состояния: проверяем ещё раз внутри, чтобы не было двойников
    setConstructions((prev) => (prev.some((x) => x.repoFile === fileName) ? prev.map((x) => (x.repoFile === fileName ? { ...x, script: res.script, source: text, rb } : x)) : [...prev, c]));
    if (switchTo) requestSwitch(c.id);
    return `добавлено новое построение «${c.name}» (операторов ${res.stats.statements}, деталей ${res.stats.pieces}${warn})`;
  }
  /** «каталог.txt» из папки VS Code: раздел, категория, цена, доступные рукава и т. п. */
  function applyCatalogText(text: string): { msg: string; problems: string[] } {
    const r = applyCatalogFile(text, constructionsRef.current);
    setCatalogCodes(r.updated.map((x) => x.trim().toUpperCase()));
    constructionsRef.current = r.list;
    setConstructions(r.list);
    return { msg: r.updated.length ? `обновлены изделия: ${r.updated.join(", ")}` : "ни одного изделия не обновлено", problems: r.problems };
  }
  const catalogLocked = false; // сохранённые/каталожные модели тоже редактируются: правка делает модель несохранённой
  function renameConstruction() {
    const name = window.prompt("Новое название построения:", current.name);
    if (!name) return;
    setConstructions((prev) => prev.map((c) => (c.id === currentId ? { ...c, name } : c)));
  }
  function deleteConstruction() {
    if (constructions.length <= 1) { alert("Нельзя удалить последнее построение."); return; }
    if (!window.confirm(`Удалить построение "${current.name}"? Это необратимо.`)) return;
    const rest = constructions.filter((c) => c.id !== currentId);
    setConstructions(rest);
    setCurrentId(rest[0].id);
  }
  // убрать из списка построения, чьих файлов уже нет в папке VS Code (переименовали или удалили)
  function pruneMissing(missing: string[]) {
    const rest = constructions.filter((c) => !c.repoFile || !missing.includes(c.repoFile));
    if (rest.length === 0) { alert("Нельзя убрать все построения."); return; }
    setConstructions(rest);
    if (!rest.some((c) => c.id === currentId)) setCurrentId(rest[0].id);
  }
  function updateBuiltinToLatest() {
    if (!window.confirm("Заменить текущий текст этого построения на последнюю встроенную версию? Все ваши правки в нём будут потеряны.")) return;
    setConstructions((prev) => prev.map((c) => (c.id === EMKO_BUILTIN_ID ? { ...c, script: EMKO_DRESS_SCRIPT } : c)));
  }

  // Примечания к вязанию — из строк построения «// Примечание: …».
  const knitNotes = useMemo(
    () => script.split(/\r?\n/)
      .map((line) => line.match(/^\s*\/\/\s*(?:примечание|инструкция)\s*:\s*(.+)$/i)?.[1]?.trim())
      .filter((x): x is string => !!x),
    [script],
  );
  const scriptWarnings = useMemo(
    () => script.split("\n")
      .filter((l) => l.includes("⚠"))
      .map((l) => l.slice(l.indexOf("⚠")).trim()), // отбрасываем код перед комментарием — оставляем только сам текст
    [script]
  );

  // значения входных параметров построения (input("имя", по_умолчанию)) — отдельно для каждого построения
  const [inputVals, setInputVals] = useState<Record<string, Record<string, number>>>(() => {
    try {
      const raw = localStorage.getItem("stroykroy.inputVals.v1");
      const p = raw ? JSON.parse(raw) : {};
      return p && typeof p === "object" ? (p as Record<string, Record<string, number>>) : {};
    } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem("stroykroy.inputVals.v1", JSON.stringify(inputVals)); } catch { /* без сохранения */ }
  }, [inputVals]);
  const curInputs = inputVals[currentId];
  // Припуски на швы: галочка «показывать/выгружать» + свой размер припуска, см (запоминаются в браузере).
  // Размер уходит в опцию seam_allowance всех построений изделия; когда галочка снята — туда уходит 0, и отключаются
  // в том числе припуски, построенные самим скриптом (подгиб и т. п.).
  const [showAllowance, setShowAllowance] = useState<boolean>(() => {
    try { return localStorage.getItem("stroykroy.showAllowance2") !== "0"; } catch { return true; }
  });
  const [seamCustom, setSeamCustom] = useState<number>(() => {
    try { const v = Number(localStorage.getItem("stroykroy.seamCustom")); return Number.isFinite(v) && v > 0 ? v : 1; } catch { return 1; }
  });
  useEffect(() => {
    try { localStorage.setItem("stroykroy.showAllowance2", showAllowance ? "1" : "0"); localStorage.setItem("stroykroy.seamCustom", String(seamCustom)); } catch { /* хранилище недоступно — не страшно */ }
  }, [showAllowance, seamCustom]);
  const seamEff = showAllowance ? seamCustom : 0;
  const effVals = useMemo(() => {
    const out: Record<string, Record<string, number>> = { ...inputVals };
    for (const c of constructions) out[c.id] = { ...(inputVals[c.id] ?? {}), seam_allowance: seamEff };
    return out;
  }, [inputVals, constructions, seamEff]);
  const [openOpt, setOpenOpt] = useState<string | null>(null); // какая опция раскрыта в полоске справа
  // показывать все значения опции (из документа .rb) или только отмеченные «покупателю»
  const [showAllOpts, setShowAllOpts] = useState<Record<string, boolean>>({});
  // какая связь опций настраивается: обработка горловины или линия горловины спинки
  const [depChild, setDepChild] = useState<"facing_t" | "opt_6">("facing_t");
  function setInputValue(name: string, v: number, id: string = currentId) {
    setInputVals((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), [name]: v } }));
  }
  /** Галочка «покупателю» в сетке вариантов: какие значения опции показывать на сайте (пусто — все). */
  function toggleShownValue(id: string, opt: string, v: number, all: number[]) {
    setConstructions((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const cur = c.shownValues?.[opt];
      // если явного выбора нет (или сохранён «все значения») — берём умолчание: у горловин только 101
      const base = cur && cur.length && cur.length < all.length ? cur : (opt === "opt_5" || opt === "opt_6") ? [101] : all;
      const set = new Set(base);
      if (set.has(v)) set.delete(v); else set.add(v);
      const shown = { ...(c.shownValues ?? {}) };
      if (set.size === 0 || set.size === all.length) delete shown[opt];
      else shown[opt] = [...set].sort((a, b) => a - b);
      return { ...c, shownValues: shown };
    }));
  }
  /** Сбросить отметки «покупателю» у опции: вернуть умолчание (у горловин — 101, у остальных — все значения). */
  function resetShownValues(id: string, opt: string) {
    setConstructions((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const shown = { ...(c.shownValues ?? {}) };
      delete shown[opt];
      return { ...c, shownValues: shown };
    }));
  }
  // Изделие собирается из элементов: основа + рукав + воротник… Основа отдаёт export_*, элементы принимают import_* (chain.ts)
  const chain = useMemo(() => runChain(constructions, current, M, P, effVals, runSettings), [constructions, current, M, P, effVals, runSettings]);
  // Несовместимые опции: с рукавом обработка проймы не нужна — сбрасываем её на 0,
  // а opt_8 («рукав или пройма») переводим в длину рукава. Иначе пользователь нажмёт всё подряд и получит ошибку.
  useEffect(() => {
    const el = chain.elements.find((e) => e.c.kind === "sleeve" || /рукав/i.test(e.role));
    if (!el) return;
    const fs = chain.own.inputs.find((i) => i.name === "facing_s" && i.option);
    if (fs && fs.value !== 0) setInputValue("facing_s", 0, currentId);
    const o8 = chain.own.inputs.find((i) => i.name === "opt_8" && i.option);
    if (o8 && (o8.value === 0 || (o8.value >= 11 && o8.value <= 13))) setInputValue("opt_8", 1, currentId);
    // par_81 — «Форма выреза проймы» (par_401 — Strap halter, не трогаем)
    const o81 = chain.own.inputs.find((i) => i.name === "opt_81" && i.option);
    if (o81 && o81.values && o81.values.length) {
      const first = Number(Array.isArray(o81.values[0]) ? o81.values[0][0] : o81.values[0]);
      if (o81.value !== first) setInputValue("opt_81", first, currentId);
    }
  }, [chain]);
  // Связи опций: если зависимая опция приняла недопустимое для родителя значение — сбрасываем
  // на первое разрешённое (как на сайте), чтобы пользователь не получил ошибку.
  useEffect(() => {
    const deps = current.deps as Record<string, Record<string, Record<string, string[]>>> | undefined;
    if (!deps) return;
    const own = chain.own.inputs;
    const byName = new Map(own.filter((i) => i.option).map((i) => [i.name, i]));
    for (const [parentName, byVal] of Object.entries(deps)) {
      const p = byName.get(parentName);
      if (!p) continue;
      for (const [childName, allowed] of Object.entries(byVal[String(p.value)] ?? {})) {
        const c = byName.get(childName);
        if (!c || !allowed.length) continue;
        if (!allowed.includes(String(c.value))) setInputValue(childName, Number(allowed[0]), currentId);
      }
    }
  }, [chain, current.deps]);
  const scriptResult = useMemo(() => ({ ...chain.own, pieces: chain.pieces }), [chain]);
  // Пол и возраст берутся из построения: gender = 1 (женщины) / 2 (мужчины) / не задан или 0 (унисекс — можно выбрать и женскую, и мужскую таблицу); age = 1 — ребёнок, age = 2 — взрослый (не задан — взрослый).
  // От них зависит, какая таблица типовых фигур доступна: женщины — ОСТ, мужчины — ГОСТ 17521-72, мальчики/девочки — ГОСТ 17917/17916.
  const figGenderRaw = Number((scriptResult.переменные as Record<string, unknown>).gender);
  const figWomen = figGenderRaw !== 2; // gender = 1 или не задан/0 (унисекс — доступны обе таблицы)
  const figMen = figGenderRaw !== 1;
  const figKid = Number((scriptResult.переменные as Record<string, unknown>).age) === 1;
  // Типовая фигура детей/мужчин, выставленная сейчас, и её сомнительные значения (распознаны со скана — стоит сверить со стандартом)
  const stdFig = useMemo(() => { const m = M as unknown as Record<string, number>; return findBoyFigure(m) ?? findGirlFigure(m) ?? findMenFigure(m); }, [M]);
  const warnKeys = useMemo(() => new Set(stdFig?.uncertainKeys ?? []), [stdFig]);
  // Типовая фигура запоминается по ассортименту (женщины / мужчины / мальчики / девочки): конструктор выбирает размер один раз и работает с ним.
  // Мерки меняются сами только при СМЕНЕ ассортимента (открыли детское изделие после женского и т. п.): подставляется последний выбранный размер
  // этого ассортимента, а если его не было — размер по умолчанию. Открытие других файлов того же ассортимента размер не сбрасывает.
  const needGroup = figKid ? (figGenderRaw === 1 ? "girls" : "boys") : figGenderRaw === 2 ? "men" : "women";
  // «Мой размер» по ассортименту: сохраняется в браузере и помечается звездой в списке
  const [myFigs, setMyFigs] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("stroykroy.lastFigure") ?? "{}") as Record<string, string>; } catch { return {}; }
  });
  const rememberFig = (group: string, id: string) => {
    try { const o = JSON.parse(localStorage.getItem("stroykroy.lastFigure") ?? "{}"); o[group] = id; localStorage.setItem("stroykroy.lastFigure", JSON.stringify(o)); } catch { /* нет */ }
    setMyFigs((o) => ({ ...o, [group]: id }));
  };
  const lastFig = (group: string): string | undefined => { try { return JSON.parse(localStorage.getItem("stroykroy.lastFigure") ?? "{}")[group]; } catch { return undefined; } };
  const Mref = useRef(M); Mref.current = M;
  const prevGroup = useRef("");
  useEffect(() => {
    if (prevGroup.current === needGroup) return;
    const first = prevGroup.current === ""; // первый запуск страницы: подставляем и тот размер, что выбирали в прошлый раз
    prevGroup.current = needGroup;
    const m = Mref.current as unknown as Record<string, number>;
    const curGroup = findBoyFigure(m) ? "boys" : findGirlFigure(m) ? "girls" : findMenFigure(m) ? "men" : findStandardFigure(Mref.current) ? "women" : "own";
    if ((curGroup === needGroup && !(first && lastFig(needGroup))) || curGroup === "own") return; // уже нужный ассортимент или мерки правили вручную — не перетираем
    const id = lastFig(needGroup);
    if (needGroup === "women") {
      const f = (id && getStandardFigure(id)) || getStandardFigure("164-96-104");
      if (f) { setM({ ...f.measurements }); setGirths("full"); setBody({ height: f.height, bust: f.bust }); }
      return;
    }
    const get = needGroup === "girls" ? getGirlFigure : needGroup === "boys" ? getBoyFigure : getMenFigure;
    const f = (id && get(id)) || (needGroup === "men" ? undefined : get(DEFAULT_KID_FIGURE_ID));
    if (f) { setM({ ...f.measurements } as unknown as Measurements); setGirths("full"); setBody({ height: f.height, bust: f.chest }); }
  }, [needGroup]); // eslint-disable-line react-hooks/exhaustive-deps
  const warnText = "Значение распознано неуверенно: сверьте с таблицей стандарта";
  const curKind: ElementKind = current.kind ?? "base";
  // элементы основы для технического рисунка (точки привязки): у конструктора — все разрешённые, у готового изделия — только перечисленные в каталоге (например, рукав WSL21001 у свитшота)
  const sketchElements = (kind: string) => (modeOf(current) === "constructor"
    ? allowedElements(constructions, current, kind)
    : constructions.filter((c) => c.kind === kind && (current.allowed?.[kind] ?? []).includes(c.id)));
  function patchCurrent(patch: Partial<SavedConstruction>) {
    setConstructions((prev) => prev.map((c) => (c.id === currentId ? { ...c, ...patch } : c)));
  }
  function setSlot(kind: string, id: string) {
    const next = { ...(current.attached ?? {}) };
    if (id) next[kind] = id; else delete next[kind];
    patchCurrent({ attached: next });
  }
  // Любой загруженный алгоритм — к открытой основе: рукав и воротник встают на своё место, остальное (манжета, карман…) — «вручную», без условий
  const [elemFilter, setElemFilter] = useState("");
  function toggleElement(id: string) {
    const c = constructions.find((x) => x.id === id);
    if (!c) return;
    const att = { ...(current.attached ?? {}) };
    let extra = [...(current.extra ?? [])];
    let blocked = [...(current.blocked ?? [])];
    const slot = Object.keys(att).find((k) => att[k] === id);
    const linked = chain.elements.some((e) => e.c.id === id);
    if (slot) delete att[slot];
    else if (extra.includes(id)) extra = extra.filter((x) => x !== id);
    else if (linked) blocked.push(id); // подключился сам по опции — отключаем
    else {
      blocked = blocked.filter((x) => x !== id);
      if (c.kind === "sleeve" || c.kind === "collar") att[c.kind] = id;
      else extra.push(id);
    }
    // выбрали элементы сами — значит, нужен ровно этот набор: автоподключение по опциям выключаем (включается галочкой)
    patchCurrent({ attached: att, extra, blocked, noLinks: true, suppressed: (current.suppressed ?? []).filter((k) => k !== c.kind) });
  }
  function openFromCatalog(baseId: string, picked: Record<string, string>) {
    setConstructions((prev) => prev.map((c) => (c.id === baseId ? { ...c, attached: picked } : c)));
    setCurrentId(baseId);
    // для себя показываем ВСЕ мерки: режим «Пользователь» (только отмеченные) включается кнопкой, а не сам
    setUserView(false);
    setTab("measurements");
  }
  /** Фото элемента (рукав и т. п.): показываются на сайте, когда элемент выбран. */
  async function addElementPhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const have = current.photos ?? [];
    const room = SHOP_MAX_PHOTOS - have.length;
    if (room <= 0) { showNotice(`Можно не больше ${SHOP_MAX_PHOTOS} фото.`); return; }
    const added: string[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      try { added.push(await photoToDataUrl(f)); } catch (e) { showNotice(`Фото «${f.name}»: ${(e as Error).message}`); }
    }
    if (added.length) patchCurrent({ photos: [...have, ...added] });
  }
  /* ---------- витрина сохранённой модели: окно по галочке «В каталог на сайте» ---------- */
  async function addModelShopPhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const room = SHOP_MAX_PHOTOS - shopDraft.photos.length;
    if (room <= 0) { showNotice(`Можно не больше ${SHOP_MAX_PHOTOS} фото.`); return; }
    const added: string[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      try { added.push(await photoToDataUrl(f)); } catch (e) { showNotice(`Фото «${f.name}»: ${(e as Error).message}`); }
    }
    if (added.length) setShopDraft((d) => ({ ...d, photos: [...d.photos, ...added] }));
  }
  function openModelShop(m: SavedModel) {
    const base = constructions.find((c) => (c.kind ?? "base") === "base" && c.name === m.baseCode);
    const sh = m.shop ?? {};
    setShopDraft({
      title: (sh.title ?? "").trim() || (m.title ?? "").trim(),
      price: sh.price != null ? String(sh.price) : (base?.shop?.price != null ? String(base.shop.price) : ""),
      description: sh.description ?? base?.shop?.description ?? "",
      photos: sh.photos ?? base?.shop?.photos ?? [],
      section: sh.section ?? base?.section ?? "Женская одежда",
      category: sh.category ?? base?.category ?? "",
    });
    setShopModel(m);
  }
  function saveModelShop() {
    const m = shopModel;
    if (!m) return;
    const price = Number(String(shopDraft.price).replace(",", "."));
    const shop = {
      title: shopDraft.title.trim(),
      price: Number.isFinite(price) && price > 0 ? price : null,
      description: shopDraft.description,
      photos: shopDraft.photos,
      section: shopDraft.section,
      category: shopDraft.category.trim(),
    };
    setModels((p) => p.map((x) => (x.id === m.id ? { ...x, publish: true, title: shop.title || x.title, shop } : x)));
    setShopModel(null);
    showNotice(`Модель ${m.code} выставлена в каталог: ${shop.title}. ${modelsWhere()}`);
  }
  function publishCatalog() {
    // Отметки «покупателю» есть и у основы, и у элементов: в модель (и на сайт) уходит общий список по именам опций
    const shownAll = (bs: SavedConstruction): Record<string, number[]> => {
      const out: Record<string, number[]> = { ...(bs.shownValues ?? {}) };
      for (const r of ELEMENT_ROLES) for (const e of allowedElements(constructions, bs, r.kind)) {
        for (const [k, v] of Object.entries(e.shownValues ?? {})) if (!out[k] || !out[k].length) out[k] = v;
      }
      // По умолчанию у горловин покупателю открыт только 101 — остальные отмечаются галочками
      if (!out.opt_5 || !out.opt_5.length) out.opt_5 = [101];
      if (!out.opt_6 || !out.opt_6.length) out.opt_6 = [101];
      return out;
    };
    // Витрина сайта — только сохранённые модели (вкладка «Модели»). Изделия-конструкции на сайт больше не уходят:
    // они остаются в мастерской как основа для моделей и элементов. Старые товары с сайта убираются при импорте
    // (чего нет в файле — то скрывается с витрины).
    const bases: SavedConstruction[] = [];
    const products = bases.map((b) => {
      const elements: Record<string, { id: string; name: string; script: string; photos: string[]; sketch: unknown }[]> = {};
      // у готового изделия элементы публикуются, только если каталог явно их перечислил (рукав свитшота): для рисунка и сборки
      for (const r of modeOf(b) === "constructor" ? ELEMENT_ROLES : ELEMENT_ROLES.filter((x) => (b.allowed?.[x.kind] ?? []).length > 0)) {
        const list = allowedElements(constructions, b, r.kind);
        if (list.length) elements[r.kind] = list.map((e) => ({ id: e.id, name: e.name, script: e.script, photos: e.photos ?? [], sketch: e.sketch ?? null }));
      }
      const links = linksOf(constructions, b).map((l) => ({ ...l, script: constructions.find((c) => c.id === l.element)?.script }));
      const sh = b.shop ?? {};
      const shop = {
        forSale: !!sh.forSale,
        title: (sh.title ?? "").trim() || b.name,
        description: sh.description ?? "",
        price: sh.price ?? null,
        currency: "RUB",
        photos: sh.photos ?? [],
      };
      return { links, id: b.id, name: b.name, craft: craftOf(b), mode: modeOf(b), section: b.section ?? "Женская одежда", category: b.category, script: b.script, shownOptions: b.shownOptions ?? null, elements, requiredElements: b.required ?? {}, defaultElements: b.attached ?? {}, shop, sketch: b.sketch ?? null, shownValues: shownAll(b) };
    });
    // Сохранённые модели: та же структура, что у изделий, плюс снимок настроек (размер, опции, прибавки).
    // Сайт создаёт из них товар, а движок применяет настройки как значения по умолчанию.
    const roleKind = new Map(ELEMENT_ROLES.map((r) => [r.title, r.kind]));
    const modelProducts = models.map((m) => {
      const base = constructions.find((c) => (c.kind ?? "base") === "base" && c.name === m.baseCode);
      if (!base) return null;
      const elements: Record<string, { id: string; name: string; script: string; photos: string[]; sketch: unknown }[]> = {};
      for (const r of ELEMENT_ROLES) {
        const list = allowedElements(constructions, base, r.kind);
        if (list.length) elements[r.kind] = list.map((e) => ({ id: e.id, name: e.name, script: e.script, photos: e.photos ?? [], sketch: e.sketch ?? null }));
      }
      const links = linksOf(constructions, base).map((l) => ({ ...l, script: constructions.find((c) => c.id === l.element)?.script }));
      const attached: Record<string, string> = {};
      for (const r of m.snapshot.roles) {
        const kind = roleKind.get(r.title);
        if (!kind || !r.code) continue;
        const el = allowedElements(constructions, base, kind).find((e) => e.name === r.code || e.id === r.code);
        if (el) attached[kind] = el.id;
      }
      const sh = base.shop ?? {};
      const o = m.snapshot;
      // Витрина модели — из окна «В каталог на сайте»; чего не заполнено, берём с основы
      const ms = m.shop ?? {};
      const modelTitle = (ms.title ?? "").trim() || (m.title ?? "").trim() || (sh.title ?? "").trim() || m.code;
      const modelPrice = ms.price != null && ms.price > 0 ? ms.price : (sh.price ?? null);
      const modelDescription = (ms.description ?? "").trim() ? (ms.description ?? "") : (sh.description ?? "");
      const modelPhotos = (ms.photos ?? []).length ? (ms.photos ?? []) : (sh.photos ?? []);
      const modelSection = (ms.section ?? "").trim() || base.section || "Женская одежда";
      const modelCategory = (ms.category ?? "").trim() || base.category || "";
      return {
        model: true,
        links, id: m.code, name: base.name, craft: craftOf(base), mode: "constructor" as const,
        section: modelSection, category: modelCategory,
        script: base.script, shownOptions: base.shownOptions ?? null, elements,
        requiredElements: base.required ?? {}, defaultElements: attached,
        shop: {
          forSale: m.publish,
          title: modelTitle,
          description: modelDescription,
          price: modelPrice,
          currency: "RUB",
          photos: modelPhotos,
        },
        sketch: base.sketch ?? null,
        shownValues: shownAll(base),
        defaults: {
          figure: o.figureId || null,
          height: o.height, bust: o.bust,
          seam: o.seamOn ? o.seam : 0,
          options: Object.fromEntries(o.options.map((x) => [x.code, x.value])),
          eases: Object.fromEntries(o.eases.filter((e) => !/^ease_/.test(e.code)).map((e) => [e.code, e.value])),
          easeValues: Object.fromEntries(o.eases.filter((e) => /^ease_/.test(e.code)).map((e) => [e.code, e.value])),
          allowanceValues: Object.fromEntries(o.allowances.map((a) => [a.code, a.value])),
          measurements: Object.fromEntries(o.measures.map((x) => [x.code, x.value])),
        },
      };
    }).filter((p): p is NonNullable<typeof p> => !!p);
    const pubModels = modelProducts.filter((p) => p.shop.forSale);
    // Сохранённые модели, у которых не нашлась основа (её нет в папке алгоритмов): такие в файл не попадут
    const lostModels = models.filter((m) => !constructions.some((c) => (c.kind ?? "base") === "base" && c.name === m.baseCode)).map((m) => m.code);
    if (pubModels.length === 0) { window.alert("В каталог попадают только сохранённые модели (вкладка «Модели») с галочкой «В каталог на сайте»." + (lostModels.length ? " Не найдена основа у моделей: " + lostModels.join(", ") + "." : "")); return; }
    // Модели, выставленные в магазин, но без цены или описания: файл всё равно сохраняем, но предупреждаем
    const incomplete = [...products, ...pubModels].filter((p) => p.shop.forSale && (!p.shop.price || !p.shop.description.trim() || p.shop.photos.length === 0));
    const blob = new Blob([JSON.stringify({ format: "stroykroy-catalog", version: 4, exportedAt: new Date().toISOString(), products, models: modelProducts }, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "stroykroy-catalog.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    const notSale = products.filter((p) => !p.shop.forSale);
    setModalText(`Файл каталога: сохранённых моделей ${pubModels.length}${pubModels.length ? " (" + pubModels.map((m) => m.id).join(", ") + ")" : ""}.\n\nНа сайт уйдут: ${products.filter((p) => p.shop.forSale).map((p) => p.shop.title || p.name).join(", ") || "ничего"}.` + (notSale.length ? `\n\nНЕ уйдут (не включено «Выставить лекала в магазин»): ${notSale.map((p) => p.shop.title || p.name).join(", ")}.` : "") + (incomplete.length ? `\n\nНе заполнены цена, описание или фото: ${incomplete.map((p) => p.shop.title).join(", ")}.` : "") + (lostModels.length ? `\n\nНе найдена основа у моделей: ${lostModels.join(", ")} — в файл не попали.` : ""));
  }
  // Опции для правой полоски: свои + опции подключённых элементов (у каждой группы свой владелец — id построения)
  const optionGroups = useMemo(() => {
    // Показываем только опции, которые сейчас реально влияют на выкройку: не выполняющиеся ветки (рукав не выбран, молнии нет…) не учитываются.
    // Опция с одним значением — не выбор (например, «Волан: без волана», когда в этом комплекте воланов нет): не показываем,
    // она появится, когда у неё будет из чего выбирать.
    // У боди в «Форме низа» есть варианты от платья — оставляем только «низ трусов», у боди свои номера.
    const hasSleeve = chain.elements.some((e) => e.c.kind === "sleeve" || /рукав/i.test(e.role));
    const trusOnly = <T extends { values?: (number | [number, string])[] | null }>(i: T): T => {
      const vals = (i.values ?? []) as (number | [number, string])[];
      const trus = vals.filter((v) => Array.isArray(v) && /низ трусов/i.test(String(v[1] ?? "")));
      return trus.length >= 2 ? { ...i, values: trus } : i;
    };
    // opt_8 — общий параметр «рукав или пройма»: с рукавом показываем только длины рукава (1–6),
    // без рукава — только обработку проймы (0 и 11–13). Иначе в списке «Длина рукава» видны чужие значения.
    const sleeveVals = <T extends { name?: string; values?: (number | [number, string])[] | null }>(i: T): T => {
      if (i.name !== "opt_8") return i;
      const vals = (i.values ?? []) as (number | [number, string])[];
      const num = (v: number | [number, string]) => (Array.isArray(v) ? v[0] : v);
      const keep = vals.filter((v) => { const n = num(v); return hasSleeve ? n >= 1 && n <= 6 : n === 0 || (n >= 11 && n <= 13); });
      return keep.length ? { ...i, values: keep } : i;
    };
    const live = (r: { inputs: typeof chain.own.inputs; relevant?: string[] | null }) => { const rel = r.relevant ? new Set(r.relevant) : null; return r.inputs.filter((i) => i.option && (!rel || rel.has(i.name)) && !(i.values && i.values.length < 2)).map(trusOnly).map(sleeveVals); };
    // опции про рукав (длина рукава и т. п.) нужны, только когда рукав выбран; у самого элемента-рукава они остаются
    const g: { id: string; title: string | null; inputs: typeof chain.own.inputs }[] = [{ id: currentId, title: null, inputs: live(chain.own).filter((i) => hasSleeve || curKind !== "base" || !/рукав/i.test(i.title ?? "")) }];
    // с рукавом пройму не обрабатывают — «Обработка проймы» основы уходит, у рукава остаётся его «низ рукава»
    if (hasSleeve) g[0].inputs = g[0].inputs.filter((i) => i.name !== "facing_s" && i.name !== "opt_8" && i.name !== "opt_81");
    // «Ткань» (fabric) — параметр деталей (рукав, воротник, манжета): пока ни одна не подключена, у основы его не показываем
    const fabricAttached = chain.elements.some((e) => e.result.inputs.some((i) => i.option && i.name === "fabric"));
    if (!fabricAttached) g[0].inputs = g[0].inputs.filter((i) => i.name !== "fabric");
    // Вид спинки: «капля» (opt_7) — при 0; при швах (1, 2) — молния (opt_21) и длина застёжки (opt_22)
    const backView = chain.own.inputs.find((i) => i.name === "opt_18")?.value;
    g[0].inputs = g[0].inputs.filter((i) => {
      if (i.name === "opt_7") return backView === 0 || backView === 1 || backView === 2;
      if (i.name === "opt_21" || i.name === "opt_22") return backView === 1 || backView === 2;
      return true;
    });
    for (const e of chain.elements) g.push({ id: e.c.id, title: `${e.role}: ${e.c.name}`, inputs: live(e.result) });
    // Опции общие для всего изделия: показываем один раз — в группе основы (у неё есть подписи значений,
    // например «Линия горловины переда: круглая, по шее»). У элементов те же имена — это дубли: скрываем,
    // иначе в панели появляется вторая «Линия горловины переда» с голым числом (222).
    // имя опции сравниваем без префикса: движок может отдать par_5, а основа объявляет opt_5 — это одна и та же опция
    const normName = (n: string) => n.replace(/^(opt|par)_/, "");
    const baseNames = new Set<string>(g[0].inputs.map((i) => normName(i.name)));
    for (const x of g.slice(1)) x.inputs = x.inputs.filter((i) => !baseNames.has(normName(i.name)) && i.name !== "seam_allowance");
    // Одинаковые опции (по имени без opt_/par_ и по подписи) оставляем один раз на всё изделие:
    // у воротника своя «Линия горловины переда» — это тот же выбор, дублировать его не нужно.
    const seenOpt = new Set<string>();
    for (const x of g) {
      x.inputs = x.inputs.filter((i) => {
        const key = normName(i.name) + "|" + (i.title ?? "");
        const byTitle = i.title ? "t|" + i.title : "";
        if (seenOpt.has(key) || (byTitle && seenOpt.has(byTitle))) return false;
        seenOpt.add(key);
        if (byTitle) seenOpt.add(byTitle);
        return true;
      });
    }
    return g.filter((x) => x.inputs.length > 0);
  }, [chain, currentId]);
  // «Материал» (основной / рибана) относится к деталям обработки: показываем, для чего он сейчас —
  // по текущим обработкам горловины, низа рукава и пояса
  const materialParts = useMemo(() => {
    const val = (name: string) => chain.own.inputs.find((i) => i.name === name)?.value ?? chain.elements.flatMap((e) => e.result.inputs).find((i) => i.name === name)?.value;
    const parts: string[] = [];
    const ft = val("facing_t");
    if (ft === 1) parts.push("цельнокроеная обтачка");
    else if (ft === 2) parts.push("обтачка горловины");
    else if (ft === 3) parts.push("закрытая окантовка горловины");
    else if (ft === 4) parts.push("окантовка горловины");
    else if (ft === 5) parts.push("стойка");
    const sleeve = chain.elements.find((e) => e.c.kind === "sleeve" || /рукав/i.test(e.role));
    if (sleeve) {
      const fs = sleeve.result.inputs.find((i) => i.name === "facing_s")?.value;
      if (fs === 1) parts.push("манжета");
      else if (fs === 2) parts.push("окантовка рукава");
      else if (fs === 0) parts.push("подгиб рукава");
    }
    if (val("facing_b") === 1) parts.push("пояс");
    return parts;
  }, [chain]);
  // --- Заказ: набор алгоритмов, опций и прибавок изделия в .xlsx ---
  const EXTRA_TITLE = "Доп. элементы", AUTO_TITLE = "Автоподключение";
  const codeOf = (c: SavedConstruction) => (c.repoFile ? c.repoFile.replace(/^.*\//, "").replace(/\.(rb|alg)$/i, "") : c.name);
  // Имя файла рисунка в базе: из имени файла алгоритма, иначе транслит названия, иначе id построения.
  // Без этого русские названия превращались в пустое имя и рисунок не сохранялся.
  const imageNameFor = (c: SavedConstruction): string => {
    const fromFile = c.repoFile ? c.repoFile.replace(/^.*\//, "").replace(/\.(rb|alg)$/i, "") : "";
    const raw = (fromFile || c.name || c.id).trim();
    const tr: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "c", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
    // если в названии есть код алгоритма (JBD41001, JRK41001) — берём его: файлы в базе называются по коду
    const code = raw.match(/[A-Za-z]{2,}\\d{3,}/);
    if (code) return code[0].toUpperCase();
    const latin = [...raw.toLowerCase()].map((ch) => tr[ch] ?? ch).join("");
    return (latin.replace(/[^a-z0-9_.-]/g, "").replace(/^[.-]+/, "") || c.id);
  };
  const orderBase = curKind === "base" ? current : null;
  // Всё, что входит в заказ/модель, из того, что сейчас на экране
  function collectOrder(title: string): OrderOut | null {
    if (!orderBase) return null;
    const parts = [chain.own, ...chain.elements.map((e) => e.result)];
    const uniq = <T extends { name: string }>(a: T[]) => a.filter((x, i) => a.findIndex((y) => y.name === x.name) === i);
    const date = new Date().toISOString().slice(0, 10);
    const roles = ELEMENT_ROLES.map((r) => { const c = constructions.find((x) => x.id === orderBase.attached?.[r.kind]); return { title: r.title, code: c ? codeOf(c) : "", note: c ? c.name : "без элемента" }; });
    const extras = (orderBase.extra ?? []).map((id) => constructions.find((x) => x.id === id)).filter((c): c is SavedConstruction => !!c);
    if (extras.length) roles.push({ title: EXTRA_TITLE, code: extras.map(codeOf).join(", "), note: "подключены вручную: " + extras.map((c) => c.name).join(", ") });
    roles.push({ title: AUTO_TITLE, code: orderBase.noLinks ? "нет" : "да", note: "подключать пояс, манжету и др. по опциям" });
    const linked = chain.elements.filter((e) => !Object.values(orderBase.attached ?? {}).includes(e.c.id)).map((e) => `${codeOf(e.c)} (${e.role})`);
    const options = optionGroups.flatMap((g) => {
      const c = constructions.find((x) => x.id === g.id);
      return g.inputs.map((i) => {
        const hit = (i.values ?? []).find((v) => (Array.isArray(v) ? v[0] : v) === i.value);
        return { algo: c ? codeOf(c) : g.id, code: i.name, title: i.title ?? i.name, value: i.value, label: Array.isArray(hit) ? hit[1] : "" };
      });
    });
    const eases = uniq(parts.flatMap((r) => r.eases)).filter((e) => e.value !== null).map((e) => ({ code: e.name, title: e.title, value: e.value as number, min: e.min, max: e.max, unit: e.unit ?? "см" }));
    const allowances = uniq(parts.flatMap((r) => r.allowances)).filter((a) => a.name !== "seam_allowance" && a.value !== null).map((a) => ({ code: a.name, title: a.title, value: a.value as number, max: a.max }));
    // в модель пишем все размерные признаки (даже незаполненные) — они нужны для манекена и симуляции
    const mk = Array.from(new Set<string>([
      ...(MEASUREMENT_ORDER as string[]),
      ...(stdFig ? Object.keys(stdFig.measurements) : []),
      ...Object.keys(M as unknown as Record<string, number>),
    ])).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
    // в модель пишем только мерки с числовым значением: пустые записи при открытии затирали мерки фигуры
    const measures = mk.map((k) => ({
      code: k, title: (MEASUREMENT_INFO as Record<string, { name: string }>)[k]?.name ?? ostName(k) ?? kidMeasurementName(k) ?? k, value: (M as unknown as Record<string, number>)[k],
    })).filter((x) => typeof x.value === "number" && Number.isFinite(x.value));
    return {
      title, date, baseCode: codeOf(orderBase), baseName: orderBase.name, roles, linked,
      figureId: stdFig?.id ?? figure?.id ?? "свои мерки", seam: seamCustom, seamOn: showAllowance, height: body.height, bust: body.bust,
      options, eases, allowances, measures,
    };
  }
  function downloadXlsx(o: OrderOut, fileName: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(writeXlsx(buildOrderSheets(o)));
    a.download = fileName.replace(/[\\/:*?"<>|]/g, "_");
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function exportOrder(title: string) {
    const o = collectOrder(title);
    if (!o) { showNotice("Откройте основу изделия — заказ собирается от основы."); return; }
    downloadXlsx(o, `Заказ ${[title.trim(), o.baseCode].filter(Boolean).join(" ")} ${o.date}.xlsx`);
    showNotice("Заказ сохранён в файл .xlsx (папка «Загрузки»).");
  }
  // --- Модели: сохранённые наборы с кодом АЛГОРИТМ_00001 ---
  const [models, setModels] = useState<SavedModel[]>(() => loadModels());
  useEffect(() => { saveModels(models); }, [models]);
  // Общие модели: файл «модели.json» в папке VS Code (база алгоритмов) — уходит в git, у коллеги после pull те же модели.
  // При запуске модели из файла объединяются с теми, что были только в этом браузере; дальше файл — главный.
  const modelsText = useRef<string | null>(null); // последний прочитанный/записанный текст файла — чтобы не писать и не читать по кругу
  const [modelsShared, setModelsShared] = useState(false);
  const modelsToText = (list: SavedModel[]) => "[\n" + list.map((m) => JSON.stringify(m)).join(",\n") + "\n]\n"; // модель — строка: git сливает правки построчно
  async function readModelsFile(): Promise<SavedModel[] | null> {
    try {
      const r = await fetch("/__watch/models");
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
      const j = (await r.json()) as { exists: boolean; text: string };
      if (!j.exists) { modelsText.current = ""; return []; }
      const list = JSON.parse(j.text);
      modelsText.current = j.text;
      return Array.isArray(list) ? (list as SavedModel[]) : [];
    } catch { return null; }
  }
  useEffect(() => {
    void readModelsFile().then((file) => {
      if (!file) return; // нет папки — модели только в браузере, как раньше
      setModels((cur) => [...file, ...cur.filter((m) => !file.some((f) => f.code === m.code))]);
      setModelsShared(true);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!modelsShared) return;
    const text = modelsToText(models);
    if (text === modelsText.current) return;
    const t = window.setTimeout(() => {
      modelsText.current = text;
      void fetch("/__watch/models", { method: "PUT", body: text }).then((r) => { if (!r.ok) showNotice("Не удалось записать модели в файл «модели.json» в папке."); });
    }, 500);
    return () => window.clearTimeout(t);
  }, [models, modelsShared]); // eslint-disable-line react-hooks/exhaustive-deps
  async function reloadModelsFile() {
    const prev = modelsText.current;
    const file = await readModelsFile();
    if (!file || modelsText.current === prev) return;
    setModels(file); // изменения пришли извне (git pull) — берём файл как есть
    showNotice(`Модели обновлены из файла «модели.json» (${file.length}).`);
  }
  // Модель, которую сейчас открыли или сохранили: «Сохранить» обновляет её, «как новую» — добавляет следующую
  const [openModelId, setOpenModelId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState(""); // «Параметры списком»: сохраняется вместе с моделью
  const openModel = models.find((m) => m.id === openModelId && orderBase && m.baseCode === codeOf(orderBase)) ?? null;
  const craftOfBase = (baseCode: string): "sew" | "knit" => {
    const base = constructions.find((c) => codeOf(c) === baseCode);
    return base ? craftOf(base) : "sew";
  };
  function saveModel(title = "", asNew = false) {
    const o = collectOrder("");
    if (!o) { showNotice("Откройте основу изделия — модель сохраняется от основы."); return; }
    if (openModel && !asNew) {
      setModels((p) => p.map((m) => (m.id === openModel.id ? { ...m, title: title.trim() || m.title, snapshot: { ...o, title: m.code }, paramText: pasteText.trim() ? pasteText : m.paramText } : m)));
      showNotice(`Модель ${openModel.code} обновлена. ${modelsWhere()}`);
      return;
    }
    const code = nextModelCode(models, o.baseCode);
    const id = "m" + Math.random().toString(36).slice(2, 10);
    setModels((p) => [...p, { id, code, baseCode: o.baseCode, title: title.trim(), created: new Date().toISOString(), snapshot: { ...o, title: code }, publish: false, paramText: pasteText.trim() ? pasteText : undefined }]);
    setOpenModelId(id);
    showNotice(`Модель сохранена: ${code}. ${modelsWhere()}`);
  }
  // Куда на самом деле попала модель: коллега получит её только из файла через git
  const modelsWhere = () => (modelsShared ? "Записана в файл «модели.json»; чтобы её получила коллега — Commit и Sync в VS Code." : "Записана только в этом браузере: папка VS Code не выбрана, коллега её не получит.");
  // Открытая модель совпадает с тем, что на экране: сохранять нечего
  const sameAsSaved = (m: SavedModel) => {
    const o = collectOrder("");
    // сравниваем значения: границы прибавок и опции, появившиеся в алгоритме после сохранения, правкой не считаются
    const saved = new Set(m.snapshot.options.map((x) => x.code));
    const bare = (x: OrderOut) => JSON.stringify({
      base: x.baseCode, roles: x.roles.map((r) => [r.title, r.code]), figure: x.figureId, seam: x.seam, seamOn: x.seamOn, height: x.height, bust: x.bust,
      options: x.options.filter((v) => saved.has(v.code)).map((v) => [v.code, v.value]), eases: x.eases.map((v) => [v.code, v.value]), allowances: x.allowances.map((v) => [v.code, v.value]), measures: x.measures.map((v) => [v.code, v.value]),
    });
    return !!o && bare(o) === bare(m.snapshot) && (!m.paramText?.trim() || pasteText.trim() === m.paramText.trim());
  };
  async function importOrder(file: File) {
    try { applyOrder(parseOrderSheets(await readXlsx(await file.arrayBuffer())), "Заказ загружен"); }
    catch (e) { showNotice("Не удалось загрузить заказ: " + (e instanceof Error ? e.message : String(e))); }
  }
  function applyOrder(o: OrderIn, what: string) {
    try {
      const base = findByCode<SavedConstruction>(constructions, o.baseCode, ["base"]);
      if (!base) { showNotice(`Основа «${o.baseCode}» не найдена среди загруженных алгоритмов — загрузите её и повторите.`); return; }
      const problems: string[] = [];
      const attached: Record<string, string> = { ...(base.attached ?? {}) };
      for (const r of ELEMENT_ROLES) {
        const key = Object.keys(o.roles).find((k) => k.toLowerCase() === r.title.toLowerCase());
        if (key === undefined) continue;
        const code = o.roles[key];
        if (!code || /^без/i.test(code)) { delete attached[r.kind]; continue; }
        const el = findByCode<SavedConstruction>(constructions, code, [r.kind]);
        if (el) attached[r.kind] = el.id; else problems.push(`${r.title} «${code}» не найден`);
      }
      const exKey = Object.keys(o.roles).find((k) => k.toLowerCase() === EXTRA_TITLE.toLowerCase());
      const extra: string[] = [];
      for (const code of exKey ? o.roles[exKey].split(/[,;\s]+/).filter(Boolean) : []) {
        const el = findByCode<SavedConstruction>(constructions, code);
        if (el) extra.push(el.id); else problems.push(`элемент «${code}» не найден`);
      }
      const autoKey = Object.keys(o.roles).find((k) => k.toLowerCase() === AUTO_TITLE.toLowerCase());
      const noLinks = autoKey ? /^нет$/i.test(o.roles[autoKey].trim()) : base.noLinks;
      setConstructions((prev) => prev.map((c) => (c.id === base.id ? { ...c, attached, extra, noLinks, blocked: [] } : c)));
      const vals: Record<string, Record<string, number>> = {};
      for (const x of o.options) {
        const c = findByCode<SavedConstruction>(constructions, x.algo) ?? base;
        (vals[c.id] ??= {})[x.code] = x.value;
        (vals[base.id] ??= {})[x.code] = x.value;
      }
      setInputVals((prev) => { const n = { ...prev }; for (const [id, v] of Object.entries(vals)) n[id] = { ...(prev[id] ?? {}), ...v }; return n; });
      setEaseV((prev) => ({ ...prev, [base.id]: Object.fromEntries(o.eases.map((e) => [e.code, e.value])) }));
      setAllowV((prev) => ({ ...prev, [base.id]: Object.fromEntries(o.allowances.map((a) => [a.code, a.value])) }));
      if (o.seam !== null) { if (o.seam > 0) { setSeamCustom(o.seam); setShowAllowance(true); } else setShowAllowance(false); }
      // В пересохранённых моделях могли остаться записи мерок без значения — они не должны
      // затирать мерки фигуры (иначе изделие опять строилось «бочкой»/«пузатым»)
      const cleanMeasures = Object.fromEntries(Object.entries(o.measures).filter(([, v]) => typeof v === "number" && Number.isFinite(v)));
      const keys = Object.keys(cleanMeasures);
      // Модель помнит типовую фигуру: мерки берём из базы размерных признаков, а сохранённые
      // значения лишь уточняют. Иначе недостающие коды (рост/обхват груди) оставались от прошлой
      // фигуры — и изделие строилось «бочкой» (обхват груди чужой, талия своя).
      const fig = o.figureId ? getStandardFigure(o.figureId) : null;
      if (fig) {
        setM({ ...fig.measurements, ...cleanMeasures } as unknown as Measurements);
        setGirths("full");
        setBody({ height: fig.height, bust: fig.bust });
      } else if (keys.length) {
        const cur = M as unknown as Record<string, number>;
        const next = keys.every((k) => k in cur) ? { ...cur, ...cleanMeasures } : { ...cleanMeasures };
        setM(next as unknown as Measurements); setGirths("full");
      }
      if (o.height !== null && o.bust !== null) setBody({ height: o.height, bust: o.bust });
      requestSwitch(base.id);
      setTimeout(() => fitToWindow(), 300); // чертёж перестроился — всё изделие сразу в окне
      showNotice(`${what}: основа ${codeOf(base)}${Object.keys(attached).length ? ", элементов: " + Object.keys(attached).length : ""}; опций ${o.options.length}, прибавок ${o.eases.length + o.allowances.length}.` + (problems.length ? ` Замечания: ${problems.join("; ")}.` : ""));
    } catch (e) {
      showNotice("Не удалось загрузить заказ: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  // --- Параметры списком «имя = значение» (вкладка «Модели»): опции, прибавки, мерки и элементы — сразу к основе ---
  function applyParamText(text: string, baseCode: string): ParamListLine[] | string {
    const base = findByCode<SavedConstruction>(constructions, baseCode, ["base"]);
    if (!base) return `Основа «${baseCode}» не найдена среди загруженных алгоритмов.`;
    // строки «рукав = КОД», «воротник = нет» — выбор элементов; остальное разбирает движок
    const roleReport: ParamListLine[] = [];
    const attached: Record<string, string> = { ...(base.attached ?? {}) };
    const extra: string[] = [...(base.extra ?? [])];
    const rest = text.split(/\r?\n/).map((raw, i) => {
      const m = /^\s*(рукав|воротник|элемент|манжета|карман|пояс)\s*=\s*([^#]*?)\s*(#.*)?$/i.exec(raw);
      if (!m) return raw;
      const word = m[1].toLowerCase();
      const kind = word === "рукав" ? "sleeve" : word === "воротник" ? "collar" : null;
      const code = m[2];
      if (!code || /^(нет|без.*|0)$/i.test(code)) {
        if (kind) delete attached[kind];
        roleReport.push({ line: i + 1, text: raw.trim(), ok: true, note: kind ? "без элемента" : "" });
        return "";
      }
      // ищем среди всех загруженных алгоритмов, а не только среди «разрешённых» каталогом
      const el = findByCode<SavedConstruction>(constructions, code);
      if (!el) roleReport.push({ line: i + 1, text: raw.trim(), ok: false, note: `«${code}» не найден среди загруженных алгоритмов` });
      else {
        if (kind) attached[kind] = el.id; else if (!extra.includes(el.id)) extra.push(el.id);
        roleReport.push({ line: i + 1, text: raw.trim(), ok: true, note: el.name });
      }
      return "";
    }).join("\n");
    // элементы заданы в списке — нужен ровно этот набор, без автоподключения по опциям
    const baseX = { ...base, attached, extra, suppressed: (base.suppressed ?? []).filter((k) => !attached[k]), noLinks: roleReport.length ? true : base.noLinks };
    const list = constructions.map((c) => (c.id === base.id ? baseX : c));
    // мерки мастерской в полных обхватах (как после выбора типовой фигуры)
    const half = girths === "half";
    const Mf: Record<string, number> = { ...(M as unknown as Record<string, number>) };
    if (half) for (const k of Object.keys(Mf)) if (/^rz(1[3-9]|20|4[5-7])$/.test(k)) Mf[k] *= 2;
    const bustF = body.bust; // рост и обхват груди в мастерской всегда полные
    const valsWith = (o: Record<string, number>) => {
      const v: Record<string, Record<string, number>> = {};
      for (const c of list) v[c.id] = { ...(effVals[c.id] ?? {}), ...o };
      return v;
    };
    const settings = { girths: "full" as const, height: body.height, bust: bustF, allowanceValues: allowV[base.id] ?? {} };
    let res;
    try {
      res = applyParamList(rest, {
        run: (o, e) => runChain(list, baseX, Mf as unknown as Measurements, P, valsWith(o), { ...settings, easeValues: e }),
        scripts: list.map((c) => c.script), M: Mf, height: body.height, bust: bustF, girths: "full",
        options: { ...(inputVals[base.id] ?? {}) }, easeValues: { ...(easeV[base.id] ?? {}) },
      });
    } catch (e) { return "Не удалось разобрать список: " + (e instanceof Error ? e.message : String(e)); }
    // применяем: элементы, опции (основе и всем элементам изделия), прибавки, мерки
    setConstructions((prev) => prev.map((c) => (c.id === base.id ? { ...c, attached, extra, suppressed: baseX.suppressed, noLinks: baseX.noLinks } : c)));
    const ch = runChain(list, baseX, Mf as unknown as Measurements, P, valsWith(res.options), { ...settings, easeValues: res.easeValues });
    const ids = [base.id, ...ch.elements.map((e) => e.c.id)];
    setInputVals((prev) => { const n = { ...prev }; for (const id of ids) n[id] = { ...(prev[id] ?? {}), ...res.options }; return n; });
    setEaseV((prev) => ({ ...prev, [base.id]: res.easeValues }));
    const mk = Object.keys(res.measures);
    if (mk.length || half) {
      const next = { ...Mf };
      for (const k of mk) next[k] = res.measures[k];
      setM(next as unknown as Measurements); setGirths("full");
    }
    if (res.height !== null || res.measures.rz16 !== undefined) setBody({ height: res.height ?? body.height, bust: res.measures.rz16 ?? bustF });
    requestSwitch(base.id);
    return [...roleReport, ...res.report].sort((a, b) => a.line - b.line);
  }
  const elementCandidates = (kind: string) => allowedElements(constructions, current, kind);
  const showSidePanel = optionGroups.length > 0 || curKind === "base" && constructions.some((c) => (c.kind ?? "base") !== "base") || curKind !== "base";

  const [zoom, setZoom] = useState(1);
  const baseScale = useMemo(() => leko.autoFitScale(scriptResult.переменные, { pieces: scriptResult.pieces }), [scriptResult]);

  // --- Положение деталей на листе (только вид — на построение и текст скрипта не влияет) ---
  const [pieceXf, setPieceXf] = useState<Record<string, Record<string, Xf>>>({}); // id построения → ключ детали → смещение/поворот
  const xfNow = pieceXf[currentId] ?? EMPTY_XF;
  const pieceKeyList = useMemo(() => leko.pieceKeys(scriptResult.pieces), [scriptResult]);
  const [grab, setGrab] = useState<{ key: string; mx: number; my: number; start: Xf } | null>(null);
  const dropRef = useRef(false); // деталь только что положена нажатием кнопки — следующий за ним клик игнорируем
  const hasPieces = scriptResult.pieces.length > 0;
  const figure = useMemo(() => findStandardFigure(M), [M]); // null — мерки менялись вручную

  // --- Пометки «что показывать пользователю»: хранятся в коде оператором userInputs([...]) ---
  const [userView, setUserView] = useState(false); // вкладка «Мерки и прибавки» глазами пользователя
  // Опции, которые видит пользователь на странице чертежа: у основы дизайнер отмечает нужные (блок «В каталоге»); не отмечено ничего — видны все
  const shownGroups = useMemo(() => {
    const names = (chain.base ?? chain.from)?.shownOptions;
    if (!userView) return optionGroups;
    return optionGroups.map((g) => ({ ...g, inputs: g.inputs.filter((i) => !i.hidden && (!names || names.includes(i.name))) })).filter((g) => g.inputs.length > 0);
  }, [optionGroups, chain, userView]);
  const marked = useMemo(() => readUserInputs(script), [script]);                        // null — оператора нет, значит показывается всё
  // Все поля, которые можно пометить «показывать пользователю»: мерки, прибавки ЕМКО и прибавки построения
  // (ease_* из файла Leko — их имена известны из самого скрипта, поэтому список берём из текущего результата)
  const ALL_FIELD_KEYS: string[] = useMemo(() => [
    ...MEASUREMENT_ORDER,
    ...USER_EASE_GROUPS.flatMap((g) => g.keys),
    ...(scriptResult.eases ?? []).map((e) => e.name),
  ], [scriptResult]);
  const isMarked = (k: string) => (marked === null ? true : marked.includes(k));
  const markOf = (k: string) => ({ checked: isMarked(k), onToggle: () => toggleMark(k) });
  function toggleMark(k: string) {
    const cur = marked ?? ALL_FIELD_KEYS;
    const next = ALL_FIELD_KEYS.filter((x) => (x === k ? !cur.includes(k) : cur.includes(x)));
    // сохраняем отметки о параметрах, которых нет в списке вкладки (например, свободные члены, помеченные вручную)
    const extra = cur.filter((x) => !ALL_FIELD_KEYS.includes(x));
    setScript(writeUserInputs(script, [...next, ...extra]));
  }

  const [activeEase, setActiveEase] = useState<string | null>(null); // какая прибавка сейчас правится — её участок подсвечивается на чертеже
  const [modalText, setModalText] = useState<string | null>(null);  // окно с кнопкой «ОК» — для сообщений, которые нужно успеть прочитать
  // Витрина модели: окно открывается галочкой «В каталог на сайте»
  const [shopModel, setShopModel] = useState<SavedModel | null>(null);
  const [shopDraft, setShopDraft] = useState<{ title: string; price: string; description: string; photos: string[]; section: string; category: string }>({ title: "", price: "", description: "", photos: [], section: "Женская одежда", category: "" });
  const [notice, setNotice] = useState<string | null>(null);        // сообщение о том, что сделано с файлом при выгрузке
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showNotice(text: string) {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 12000);
  }
  const FIELD = 320; // поле вокруг чертежа, px — чтобы деталь можно было унести



  // есть ли у построения своя опция припуска; если есть и она 0 — припуски не рисуем
  const seamInput = useMemo(() => [chain.own, ...chain.elements.map((e) => e.result)].flatMap((r) => r.inputs).find((x) => x.name === "seam_allowance"), [chain]);
  const allowanceOn = showAllowance && (!seamInput || seamInput.value > 0);
  // подписи точек и деталей: на чертеже их много, при работе с формой они мешают
  const [namesOn, setNamesOn] = useState<boolean>(() => { try { return localStorage.getItem("stroykroy.names") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.names", namesOn ? "1" : "0"); } catch { /* ok */ } }, [namesOn]);

  const highlights = useMemo(() => {
    const info = activeEase ? EASE_INFO[activeEase as keyof Eases] : undefined;
    if (!info?.segments) return undefined;
    const v = scriptResult.переменные as Record<string, { x?: number; y?: number } | undefined>;
    const segs = info.segments
      .map(([a, b]) => [v[a], v[b]] as const)
      .filter(([p, q]) => p && q && typeof p.x === "number" && typeof q.x === "number") as unknown as [{ x: number; y: number }, { x: number; y: number }][];
    return segs.length ? { segments: segs, label: info.name } : undefined;
  }, [activeEase, scriptResult]);

  // --- Фоновые лекала: запомнить текущий чертёж и видеть его бледным фоном под новым ---
  const [ghosts, setGhosts] = useState<Record<string, { pieces: typeof scriptResult.pieces; xf: Record<string, Xf> }>>({});
  const [ghostOn, setGhostOn] = useState(true);
  const ghost = ghosts[currentId];
  // --- Линейка: две точки (кликом по точке чертежа или по свободному месту) ---
  const [rulerOn, setRulerOn] = useState(false);
  const [ruler, setRuler] = useState<{ a: { x: number; y: number }; b?: { x: number; y: number } } | null>(null);
  useEffect(() => { if (!rulerOn) setRuler(null); }, [rulerOn]);
  useEffect(() => {
    if (!rulerOn) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setRulerOn(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rulerOn]);
  // Точки и линии построения элементов комплекта (рукав, воротник, манжета…) — сдвинутые вместе с их деталями; ключ «имя@id элемента»
  const drawVars = useMemo(() => {
    if (!chain.elements.length) return scriptResult.переменные;
    const out: Record<string, unknown> = { ...scriptResult.переменные };
    for (const e of chain.elements) {
      const o = e.offset; if (!o) continue;
      for (const [k, v] of Object.entries(e.result.переменные ?? {})) {
        if (!v || typeof v !== "object" || leko.isPiece(v)) continue;
        try { out[`${k}@${e.c.id}`] = leko.translate([v] as never[], { x: o.dx, y: o.dy })[0]; } catch { /* не точка и не линия */ }
      }
    }
    return out;
  }, [scriptResult, chain]);
  const scriptSvg = useMemo(
    () => leko.renderScriptSvg(drawVars, {
      showLabels: namesOn, showPieceNames: namesOn, scale: baseScale * zoom, pieces: scriptResult.pieces,
      pieceTransforms: xfNow, activePiece: grab?.key ?? null, margin: hasPieces ? FIELD : 0, showAllowance: allowanceOn,
      showPoints: userView ? "contour" : true, highlights,
      ghost: ghost && ghostOn ? { pieces: ghost.pieces, transforms: ghost.xf } : undefined, ruler: ruler ?? undefined,
    }),
    [drawVars, scriptResult, baseScale, zoom, xfNow, grab?.key, hasPieces, allowanceOn, userView, highlights, ghost, ghostOn, ruler, namesOn]
  );

  // --- Градация: несколько типовых фигур сразу, контуры одного изделия разными цветами в общих координатах ---
  const [gradingIds, setGradingIds] = useState<string[]>([]);
  const gradingOn = gradingIds.length > 0; // есть отмеченные размеры — показываем их вместе; «снять все» — обычный чертёж
  // Прибавки-формулы из «Параметров списком» (ease_имя = выражение): при градации считаем их на фигуру
  const easeFormulas = useMemo(() => {
    const out: { name: string; expr: string }[] = [];
    for (const raw of pasteText.split(/\r?\n/)) {
      const line = raw.replace(/\s(#|\/\/).*$/, "").trim();
      const m = /^(ease_[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё]*)\s*:?=\s*(.+)$/.exec(line);
      if (m) out.push({ name: m[1].toLowerCase(), expr: m[2].replace(/;$/, "").trim() });
    }
    return out;
  }, [pasteText]);
  const gradingSets = useMemo(() => {
    if (!gradingOn) return [];
    const sets: { label: string; color: string; pieces: typeof scriptResult.pieces }[] = [];
    // мерка в формуле — значение фигуры (rz_N или рз_N, с подчёркиванием или без)
    const formulaValue = (expr: string, m: Record<string, number>): number => evalParamExpr(expr, (name) => {
      const mm = /^(?:rz|рз)_?(\d+)$/i.exec(name);
      if (!mm) throw new Error("неизвестное имя " + name);
      const v = m["rz" + mm[1]];
      if (v === undefined) throw new Error("нет мерки rz" + mm[1]);
      return v;
    });
    // формулы берём только для прибавок этой модели (с диапазоном), остальные строки не трогаем
    const knownEases = new Set((scriptResult.eases ?? []).filter((e) => e.min !== null && e.max !== null && e.min < e.max).map((e) => e.name.toLowerCase()));
    const forms = easeFormulas.filter((fm) => knownEases.has(fm.name));
    for (const gid of gradingIds) {
      const sep = gid.indexOf(":");
      const sex = sep >= 0 ? gid.slice(0, sep) : "w";
      const id = sep >= 0 ? gid.slice(sep + 1) : gid;
      const f = sex === "b" ? getBoyFigure(id) : sex === "g" ? getGirlFigure(id) : sex === "m" ? getMenFigure(id) : getStandardFigure(id);
      if (!f) continue;
      try {
        const bust = "bust" in f ? f.bust : f.chest;
        const Mf = { ...f.measurements } as unknown as Measurements;
        const ev: Record<string, number> = { ...(runSettings.easeValues ?? {}) };
        if (forms.length) {
          const calc: [string, number][] = [];
          for (const fm of forms) {
            try { calc.push([fm.name, formulaValue(fm.expr, f.measurements as Record<string, number>)]); } catch { /* формула не считается — остаётся значение текущей фигуры */ }
          }
          if (calc.length) {
            // диапазоны прибавок — из построения на этой фигуре
            const probe = runChain(constructions, current, Mf, P, effVals, { ...runSettings, girths: "full", height: f.height, bust });
            const limits = new Map((probe.own.eases ?? []).map((e) => [e.name.toLowerCase(), e] as const));
            for (const [name, v] of calc) {
              const l = limits.get(name);
              ev[name] = l && l.min !== null && l.max !== null ? Math.min(l.max, Math.max(l.min, v)) : v;
            }
          }
        }
        const ch = runChain(constructions, current, Mf, P, effVals, { ...runSettings, girths: "full", height: f.height, bust, easeValues: ev });
        sets.push({ label: f.id, color: leko.GRADING_COLORS[sets.length % leko.GRADING_COLORS.length], pieces: ch.pieces });
      } catch { /* размер не построился — пропускаем */ }
    }
    return sets;
  }, [gradingOn, gradingIds, constructions, current, P, effVals, runSettings, easeFormulas, scriptResult]);
  const gradingBase = useMemo(() => leko.autoFitScale({}, { pieces: gradingSets.flatMap((x) => x.pieces) }), [gradingSets]);
  const gradingSvg = useMemo(
    () => (gradingSets.length ? leko.renderGradingSvg(gradingSets, { scale: gradingBase * zoom, showAllowance: allowanceOn, margin: 0 }) : ""),
    [gradingSets, gradingBase, zoom, allowanceOn]
  );
  const showGrading = gradingOn && gradingSets.length > 0;

  // --- Скачивание: PDF в натуральную величину, PDF по листам A4/A3/A0, DXF. Положение деталей и припуски — как на экране ---
  // Ширина рулона плоттера, см (пусто — детали как на экране). Запоминается в браузере
  const [pltWidth, setPltWidth] = useState<string>(() => { try { return localStorage.getItem("sk.pltWidth") ?? ""; } catch { return ""; } });
  function changePltWidth(v: string) {
    setPltWidth(v);
    try { localStorage.setItem("sk.pltWidth", v); } catch { /* без сохранения */ }
  }
  // PDF рулон: ширина бумаги и ширина печати (меньше бумаги — поля под ролики), см. Запоминаются в браузере
  const [rollPrint, setRollPrint] = useState<string>(() => { try { return localStorage.getItem("sk.rollPrint") ?? ""; } catch { return ""; } });
  // печатать линию шва (контур без припуска); выключено — только внешний контур реза
  const [seamLine, setSeamLine] = useState<boolean>(() => { try { return localStorage.getItem("sk.seamLine") !== "0"; } catch { return true; } });
  function changeSeamLine(v: boolean) { setSeamLine(v); try { localStorage.setItem("sk.seamLine", v ? "1" : "0"); } catch { /* без сохранения */ } }
  // печать PDF цветными лекалами или чёрно-белыми (не у всех есть цветная печать)
  const [mono, setMono] = useState<boolean>(() => { try { return localStorage.getItem("sk.mono") === "1"; } catch { return false; } });
  function changeMono(v: boolean) { setMono(v); try { localStorage.setItem("sk.mono", v ? "1" : "0"); } catch { /* без сохранения */ } }
  // на лекалах только номер детали и долевая (для раскладки и раскроя)
  const [numberOnly, setNumberOnly] = useState<boolean>(() => { try { return localStorage.getItem("sk.numberOnly") === "1"; } catch { return false; } });
  function changeNumberOnly(v: boolean) { setNumberOnly(v); try { localStorage.setItem("sk.numberOnly", v ? "1" : "0"); } catch { /* без сохранения */ } }
  const [rollLen, setRollLen] = useState<string>(() => { try { return localStorage.getItem("sk.rollLen") ?? ""; } catch { return ""; } });
  function changeRoll(which: "print" | "len", v: string) {
    (which === "print" ? setRollPrint : setRollLen)(v);
    try { localStorage.setItem(which === "print" ? "sk.rollPrint" : "sk.rollLen", v); } catch { /* без сохранения */ }
  }
  const [pltLen, setPltLen] = useState<string>(() => { try { return localStorage.getItem("sk.pltLen") ?? ""; } catch { return ""; } });
  function changePltLen(v: string) { setPltLen(v); try { localStorage.setItem("sk.pltLen", v); } catch { /* без сохранения */ } }
  // Блоки вкладки «Мерки и прибавки»: свёрнутые запоминаются в браузере
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("sk.collapsed") ?? "{}"); } catch { return {}; } });
  function setCollapsedAll(next: Record<string, boolean>) { setCollapsed(next); try { localStorage.setItem("sk.collapsed", JSON.stringify(next)); } catch { /* без сохранения */ } }
  // кнопка «×» сбрасывает введённое значение до авто (пусто)
  const resetBtn = (v: string, reset: () => void) => v.trim() ? <button onClick={reset} style={{ fontSize: 11, flex: "none", padding: "0 5px" }} title="Сбросить до авто">×</button> : null;
  // Спецификация деталей: PDF A4 с русским текстом — шрифт загружается при первом скачивании
  async function downloadSpec() {
    try {
      const cname = constructions.find((c) => c.id === currentId)?.name ?? "stroykroy";
      const sizeLabel = stdFig?.id ?? figure?.id ?? `свои ${Math.round(body.height)}-${Math.round(body.bust)}`;
      const who = openModel?.code ?? (orderBase ? codeOf(orderBase) : cname);
      const pdf = leko.exportSpecPdf(scriptResult.pieces, { title: `${who} · ${sizeLabel}`, font: await loadPdfFont() });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([pdf as unknown as BlobPart], { type: "application/pdf" }));
      a.download = `${who} ${sizeLabel} Спецификация.pdf`.replace(/[^\wА-Яа-яЁё .-]+/g, "_");
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      window.alert("Не удалось сформировать спецификацию: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  async function downloadFile(kind: "pdf" | "pdfA4" | "pdfA3" | "pdfA0" | "pdfRoll" | "dxf" | "plt") {
    try {
      const cname = constructions.find((c) => c.id === currentId)?.name ?? "stroykroy";
      // имя файла: модель (или построение) + размер, чтобы файлы разных размеров не путались: «DMFT48001_00001 134-64-57.pdf»
      const sizeLabel = stdFig?.id ?? figure?.id ?? `свои ${Math.round(body.height)}-${Math.round(body.bust)}`;
      const who = openModel?.code ?? (orderBase ? codeOf(orderBase) : cname);
      const base = `${who} ${sizeLabel}`.replace(/[^\wА-Яа-яЁё .-]+/g, "_").trim() || "stroykroy";
      const font = kind === "dxf" || kind === "plt" ? undefined : await loadPdfFont(); // русские надписи в PDF
      const opts = { allowance: allowanceOn, transforms: xfNow, title: `${who} · ${sizeLabel}`, size: sizeLabel, seamLine, mono, numberOnly, font }; // подпись на листах — тоже с размером
      const save = (blob: Blob, file: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = file;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      };
      // разложим наложившиеся детали (в файле они идут в ряд с зазором)
      const info = leko.exportLayoutInfo(scriptResult.pieces, { ...opts, target: kind === "dxf" ? "aama" : "cad" });
      if (info.overlapped) showNotice(`Файл «${kind === "dxf" ? "DXF AAMA" : kind === "plt" ? "PLT" : "PDF"}»: детали накладывались друг на друга — в файле они разложены в ряд с зазором 2 см.`);
      if (kind === "dxf") {
        // DXF AAMA читается вместе с файлом градации .rul того же имени (CLO3D и другие программы)
        save(new Blob([leko.exportDxf(scriptResult.pieces, { ...opts, target: "aama" })], { type: "application/dxf" }), `${base}.dxf`);
        setTimeout(() => save(new Blob([leko.exportAamaRule()], { type: "text/plain" }), `${base}.rul`), 400);
      }
      else if (kind === "plt") {
        const pw = Number(pltWidth.replace(",", "."));
        const pl = Number(pltLen.replace(",", "."));
        const pltOpts = Number.isFinite(pw) && pw > 0 ? { ...opts, plotterWidth: pw, plotterLength: pl > 0 ? pl : undefined } : opts;
        if (pltOpts !== opts) {
          const fit = leko.plotterFit(scriptResult.pieces, { ...opts, width: pw });
          showNotice(fit.bands > 1
            ? `PLT: чертёж выше рулона ${pw} см (${fit.split.join(", ")}), поэтому разрезан на ${fit.bands} полосы по ширине рулона с рамкой-линией склейки. Длина рулона: ${Math.ceil(fit.length)} см.`
            : `PLT: детали уложены в рулон ${pw} см, длина рулона ${Math.ceil(fit.length)} см.`);
        }
        save(new Blob([leko.exportPlt(scriptResult.pieces, pltOpts)], { type: "application/vnd.hp-HPGL" }), `${base}.plt`);
      }
      else if (kind === "pdfRoll") {
        const num = (t: string) => Number(t.replace(",", "."));
        const print = num(rollPrint) > 0 ? num(rollPrint) : 91.1;
        const len = num(rollLen) > 0 ? num(rollLen) : 0;
        showNotice(`PDF рулон: ширина печати ${print} см, ${len ? `длина страницы до ${len} см, пустой хвост отрезан; чертёж длиннее разрезан на страницы` : "длина по чертежу"}${rollPrint.trim() ? "" : ". Ширина не задана — взято 91,1 см"}.`);
        save(new Blob([leko.exportPdfRoll(scriptResult.pieces, { ...opts, plotterWidth: print, plotterLength: len || undefined }) as unknown as BlobPart], { type: "application/pdf" }), `${base} рулон ${Math.round(print * 10)}.pdf`);
      }
      else if (kind === "pdf") save(new Blob([leko.exportPdf(scriptResult.pieces, opts) as unknown as BlobPart], { type: "application/pdf" }), `${base} 1-1.pdf`);
      else {
        const sheet = kind === "pdfA3" ? "A3" : kind === "pdfA0" ? "A0" : "A4";
        save(new Blob([leko.exportPdfSheets(scriptResult.pieces, sheet, opts) as unknown as BlobPart], { type: "application/pdf" }), `${base} ${sheet}.pdf`);
      }
    } catch (e) {
      window.alert("Не удалось сформировать файл: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  // --- Связка чертёж ↔ код: клик по элементу чертежа находит строку в коде, и наоборот ---
  const [editorView, setEditorView] = useState<"steps" | "code" | "rb">("steps"); // «Шаги» — строки с полями; «Код (JS)» — обычный текст
  // построение прочитано из .rb — по умолчанию показываем сам файл Ruby (части require раскрываются кликом); для остальных — «Шаги»
  const rbViewFor = useRef("");
  useEffect(() => {
    if (current.rb && rbViewFor.current !== current.id) { rbViewFor.current = current.id; setEditorView("rb"); }
    else if (!current.rb && editorView === "rb") setEditorView("steps");
  }, [current.id, current.rb]); // eslint-disable-line react-hooks/exhaustive-deps
  // правка текста .rb прямо в мастерской: перестраиваем скрипт из изменённого текста; в файл ничего не пишется
  // «Файл Ruby» слева: основа или любой элемент открытого комплекта (рукав, воротник, манжета…) — вкладками над текстом
  const [rbId, setRbId] = useState<string | null>(null);
  useEffect(() => { setRbId(null); }, [currentId]);
  const rbSet = [current, ...chain.elements.map((e) => constructions.find((x) => x.id === e.c.id)).filter((c): c is SavedConstruction => !!c)].filter((c, i, a) => c.rb && c.source && a.findIndex((x) => x.id === c.id) === i);
  const rbC = rbSet.find((c) => c.id === rbId) ?? (current.rb ? current : rbSet[0] ?? current);
  function applyRbEdit(newSource: string, newSegments: leko.RbSegment[]): string | null {
    const target = rbC;
    const rb = target.rb; if (!rb) return "построение не из .rb";
    try {
      const res = leko.rbToScript(newSource, { title: target.repoFile ?? target.name, inputsAsConstants: true });
      setConstructions((prev) => prev.map((c) => (c.id === target.id ? { ...c, script: res.script, source: newSource, rb: { dir: rb.dir, segments: newSegments, lineMap: res.lineMap } } : c)));
      return null;
    } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  function openRbLine(file: string, line: number) {
    const rb = rbC.rb; if (!rb) return;
    const dir = rb.dir.replace(/\\/g, "/").replace(/\/$/, "");
    openFileInVsCode(dir, file, line);
  }
  const stepsRootRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<number | null>(null);            // где стоит курсор в тексте кода — сюда вставляются заготовки
  const pendingSelect = useRef<{ start: number; end: number } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null); // невидимый "двойник" текста — для точного измерения, где строка окажется на экране (с учётом переноса длинных строк)
  const canvasRef = useRef<HTMLDivElement>(null);
  // «100%»: вписать весь чертёж (все детали) в видимое окно почти без полей. Меряем реальное содержимое svg (getBBox), а не размер холста с запасом по краям;
  // за два прохода масштаб устанавливается, затем окно прокручивается к левому верхнему углу чертежа.
  function fitToWindow(pass = 0) {
    const root = canvasRef.current;
    const svg = root?.querySelector("svg") as SVGSVGElement | null | undefined;
    if (!root || !svg) { setZoom(1); return; }
    let bb: DOMRect | SVGRect;
    try { bb = svg.getBBox(); } catch { setZoom(1); return; }
    const cs = getComputedStyle(root);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const availW = root.clientWidth - padX - 4, availH = root.clientHeight - padY - 4;
    if (!(bb.width > 0 && bb.height > 0 && availW > 0 && availH > 0)) { setZoom(1); return; }
    const k = Math.min(availW / bb.width, availH / bb.height);
    if (pass < 2 && Math.abs(k - 1) > 0.01) {
      setZoom((z) => z * k);
      requestAnimationFrame(() => requestAnimationFrame(() => fitToWindow(pass + 1)));
      return;
    }
    root.scrollTo(Math.max(0, bb.x - 2), Math.max(0, bb.y - 2));
  }

  // «Увеличить участок»: 🔍 ▭ — кликнуть два противоположных угла в любом месте чертежа; участок между ними занимает почти всё окно
  const [zoomPick, setZoomPick] = useState<{ first: { fx: number; fy: number } | null } | null>(null);

  // углы участка запоминаем долями размера чертежа (svg): при смене масштаба они остаются на том же месте чертежа
  const svgFrac = (x: number, y: number) => {
    const r = canvasRef.current?.querySelector("svg")?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? { fx: (x - r.left) / r.width, fy: (y - r.top) / r.height } : null;
  };
  /** Экранная точка → мировые координаты чертежа (без привязки к ближайшей точке). */
  function worldOfPoint(cx: number, cy: number): { x: number; y: number } | null {
    const svg = canvasRef.current?.querySelector("svg");
    if (!svg) return null;
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const minx = Number(svg.getAttribute("data-minx")), miny = Number(svg.getAttribute("data-miny"));
    const sc = Number(svg.getAttribute("data-scale")), pad = Number(svg.getAttribute("data-pad"));
    if (!r.width || !vb || !Number.isFinite(sc) || !sc) return null;
    const k = vb.width / r.width;
    return { x: ((cx - r.left) * k - pad) / sc + minx, y: ((cy - r.top) * k - pad) / sc + miny };
  }
  /** Мировые координаты → экранная точка (по текущему масштабу и прокрутке). */
  function screenOfWorld(w: { x: number; y: number }): { x: number; y: number } | null {
    const svg = canvasRef.current?.querySelector("svg");
    if (!svg) return null;
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const minx = Number(svg.getAttribute("data-minx")), miny = Number(svg.getAttribute("data-miny"));
    const sc = Number(svg.getAttribute("data-scale")), pad = Number(svg.getAttribute("data-pad"));
    if (!r.width || !vb || !Number.isFinite(sc) || !sc) return null;
    const k = r.width / vb.width;
    return { x: r.left + (pad + (w.x - minx) * sc) * k, y: r.top + (pad + (w.y - miny) * sc) * k };
  }
  // Участок запоминаем в мировых координатах: после смены масштаба доли экрана уже не те,
  // из-за этого раньше увеличивалось не то место.
  function zoomToRect(A: { fx: number; fy: number }, B: { fx: number; fy: number }, pass = 0, Wa?: { x: number; y: number }, Wb?: { x: number; y: number }) {
    const root = canvasRef.current; const svg = root?.querySelector("svg");
    if (!root || !svg) return;
    if (!Wa || !Wb) {
      const r = svg.getBoundingClientRect();
      Wa = worldOfPoint(r.left + A.fx * r.width, r.top + A.fy * r.height) ?? undefined;
      Wb = worldOfPoint(r.left + B.fx * r.width, r.top + B.fy * r.height) ?? undefined;
      if (!Wa || !Wb) return;
    }
    const sa = screenOfWorld(Wa), sb = screenOfWorld(Wb);
    if (!sa || !sb) return;
    const cs = getComputedStyle(root);
    const availW = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
    const availH = root.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 4;
    const w = Math.max(Math.abs(sa.x - sb.x), 20), h = Math.max(Math.abs(sa.y - sb.y), 20);
    const k = Math.min(availW / (w * 1.05), availH / (h * 1.05));
    if (pass < 3 && Math.abs(k - 1) > 0.02) {
      setZoom((z) => Math.min(60, z * k));
      requestAnimationFrame(() => requestAnimationFrame(() => zoomToRect(A, B, pass + 1, Wa, Wb)));
      return;
    }
    const pa = screenOfWorld(Wa), pb = screenOfWorld(Wb);
    if (!pa || !pb) return;
    const rr = root.getBoundingClientRect();
    const cx = (pa.x + pb.x) / 2 - rr.left + root.scrollLeft, cy = (pa.y + pb.y) / 2 - rr.top + root.scrollTop;
    root.scrollTo(Math.max(0, cx - root.clientWidth / 2), Math.max(0, cy - root.clientHeight / 2));
  }
  const [zoomMouse, setZoomMouse] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!zoomPick?.first) { setZoomMouse(null); return; }
    const mv = (ev: MouseEvent) => setZoomMouse({ x: ev.clientX, y: ev.clientY });
    window.addEventListener("mousemove", mv);
    return () => window.removeEventListener("mousemove", mv);
  }, [zoomPick]);
  useEffect(() => {
    if (!zoomPick) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setZoomPick(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomPick]);

  const [highlightedVar, setHighlightedVar] = useState<string | null>(null);
  const [pickMenu, setPickMenu] = useState<{ x: number; y: number; names: string[] } | null>(null);
  const pickMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pickMenu) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setPickMenu(null); };
    const onDown = (ev: MouseEvent) => { if (!pickMenuRef.current?.contains(ev.target as Node)) setPickMenu(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onDown); };
  }, [pickMenu]);

  /** Прокручивает textarea так, чтобы символ на позиции offset оказался по центру видимой области. Учитывает перенос длинных строк (в отличие от простого умножения на высоту строки). */
  function scrollTextareaToOffset(offset: number) {
    const ta = textareaRef.current, mirror = mirrorRef.current;
    if (!ta || !mirror) return;
    mirror.style.width = ta.clientWidth + "px";
    mirror.textContent = ta.value.slice(0, offset);
    const marker = document.createElement("span");
    marker.textContent = "|";
    mirror.appendChild(marker);
    const markerTop = marker.offsetTop;
    mirror.removeChild(marker);
    ta.scrollTop = Math.max(0, markerTop - ta.clientHeight / 2);
  }

  const varByLine = useMemo(() => {
    const m: Record<number, string> = {};
    for (const [name, line] of Object.entries(scriptResult.строки)) m[line] = name;
    return m;
  }, [scriptResult.строки]);

  function handleTextareaCursor() {
    const ta = textareaRef.current;
    if (!ta) return;
    caretRef.current = ta.selectionStart;
    const line = lineAtOffset(ta.value, ta.selectionStart);
    const varName = varByLine[line];
    setHighlightedVar(varName ?? null);
  }

  // Выделить переменную: подсветить на чертеже и показать её строку в коде
  // Клик (для .rb) или Ctrl+клик: открыть в VS Code ту строку .rb, где построена точка (если построение прочитано из .rb)
  // где в файлах .rb построена переменная: файл и строка в нём (null — построение не из .rb или переменной нет в тексте)
  // Последняя строка, где переменной присвоено значение (а не первое упоминание): на чертеже видно именно её.
  function rbLastAssign(varName: string): { file: string; line: number } | null {
    const names = [varName];
    if (/^opt_/.test(varName)) names.push(varName.replace(/^opt_/, "par_"));
    if (/^par_/.test(varName)) names.push(varName.replace(/^par_/, "opt_"));
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^A-Za-z0-9_])(${names.map(esc).join("|")})\\s*=\\s*(?!=)`);
    const isAssign = (l: string) => !/^\s*#/.test(l) && re.test(l);
    const rbText = (current.rb as { text?: string } | undefined)?.text;
    if (rbText) {
      const lines = rbText.split("\n");
      for (let i = lines.length - 1; i >= 0; i--) if (isAssign(lines[i])) return leko.rbWhere(current.rb!.segments, i + 1);
    }
    const srcLines = current.script.split("\n");
    for (let i = srcLines.length - 1; i >= 0; i--) if (isAssign(srcLines[i])) { const r = rbWhereOfLine(i, current); if (r) return r; }
    return null;
  }
  function rbWhereOfVar(varName: string): { file: string; line: number } | null {
    const last = rbLastAssign(varName);
    if (last) return last;
    const direct = rbWhereOfLine(scriptResult.строки[varName]);
    if (direct) return direct;
    // в .rb параметры записаны как par_N (в JS движок переименовал их в opt_N) — ищем по исходному имени
    const alt = varName.replace(/^opt_/, "par_");
    // сначала в склеенном тексте .rb (с раскрытыми require) — там лежат части с userEase/userAllowance
    const rbText = (current.rb as { text?: string } | undefined)?.text;
    if (rbText) {
      const rbl = rbText.split("\n");
      let ri = rbl.findIndex((l) => new RegExp(`\\b${alt}\\b`).test(l));
      if (ri < 0 && alt !== varName) ri = rbl.findIndex((l) => new RegExp(`\\b${varName}\\b`).test(l));
      if (ri >= 0) return leko.rbWhere(current.rb!.segments, ri + 1);
    }
    // главный файл: имя ищем прямо в его тексте (для него известен файл и номер строки)
    if (current.source) {
      const srcLines = current.source.split("\n");
      let si = srcLines.findIndex((l) => new RegExp(`\\b${alt}\\b`).test(l));
      if (si < 0 && alt !== varName) si = srcLines.findIndex((l) => new RegExp(`\\b${varName}\\b`).test(l));
      if (si >= 0) return { file: current.repoFile ?? `${current.name}.rb`, line: si + 1 };
    }
    const lines = current.script.split("\n");
    let idx = lines.findIndex((l) => new RegExp(`\\b${alt}\\b`).test(l));
    if (idx < 0 && alt !== varName) idx = lines.findIndex((l) => new RegExp(`\\b${varName}\\b`).test(l));
    return idx >= 0 ? rbWhereOfLine(idx, current) : null;
  }
  function rbWhereOfLine(idx: number | undefined, c: SavedConstruction = current): { file: string; line: number } | null {
    const rb = c.rb;
    if (!rb || idx === undefined || idx < 0) return null;
    let i = Math.min(idx, rb.lineMap.length - 1);
    while (i >= 0 && !rb.lineMap[i]) i--;
    return i >= 0 ? leko.rbWhere(rb.segments, rb.lineMap[i]) : null;
  }
  // куда открывать код по клику на точку: в левом окне («Файл Ruby») или в VS Code; Ctrl+клик — наоборот
  const [codeTarget, setCodeTarget] = useState<"left" | "vscode">(() => { try { return localStorage.getItem("stroykroy.codeTarget") === "vscode" ? "vscode" : "left"; } catch { return "left"; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.codeTarget", codeTarget); } catch { /* ok */ } }, [codeTarget]);
  const [rbFocus, setRbFocus] = useState<{ file: string; line: number; tick: number } | null>(null);
  function openInVsCode(varName: string): boolean {
    const rb = current.rb;
    const idx = scriptResult.строки[varName];
    if (!rb) { showNotice("Это построение не из .rb: откройте файл в VS Code и нажмите Ctrl+S — тогда Ctrl+клик заработает."); return false; }
    if (idx === undefined) { showNotice(`«${varName}» нет в тексте построения — открыть в VS Code нечего.`); return false; }
    let i = Math.min(idx, rb.lineMap.length - 1);
    while (i >= 0 && !rb.lineMap[i]) i--; // строки без отметки (объявления вначале) — берём ближайшую выше
    const where = i >= 0 ? leko.rbWhere(rb.segments, rb.lineMap[i]) : null;
    if (!where) return false;
    const dir = rb.dir.replace(/\\/g, "/").replace(/\/$/, "");
    openFileInVsCode(dir, where.file, where.line);
    showNotice(`VS Code: ${where.file}, строка ${where.line}`);
    return true;
  }
  // Где в .rb упало построение: строка скрипта → файл и строка (если построение прочитано из .rb)
  function errorWhere(c: SavedConstruction, line: number | undefined): { file: string; line: number; url: string } | null {
    const rb = c.rb;
    if (!rb || !line) return null;
    let i = Math.min(line - 1, rb.lineMap.length - 1);
    while (i >= 0 && !rb.lineMap[i]) i--;
    const w = i >= 0 ? leko.rbWhere(rb.segments, rb.lineMap[i]) : null;
    if (!w) return null;
    const dir = rb.dir.replace(/\\/g, "/").replace(/\/$/, "");
    return { file: w.file, line: w.line, url: vscodeUrl(dir, w.file, w.line) };
  }
  const ctrlRef = useRef(false);
  // клик по детали: открыть место, где она записана (ЗАПИСАТЬ)
  function jumpToPiece(i: number) {
    // детали элементов идут после деталей основы, по порядку элементов: деталь рукава открывает «Файл Ruby» рукава
    const ownN = chain.own.pieces.length;
    if (i >= ownN && chain.elements.length) {
      let k = i - ownN;
      for (const e of chain.elements) {
        if (k < e.result.pieces.length) {
          const ec = constructions.find((x) => x.id === e.c.id);
          const w = ec?.rb ? rbWhereOfLine(e.result.pieceLines?.[k], ec) : null;
          if (w) { setRbId(e.c.id); setTab("script"); setEditorView("rb"); setRbFocus({ ...w, tick: Date.now() }); }
          else showNotice(`Деталь элемента «${e.c.name}»`);
          return;
        }
        k -= e.result.pieces.length;
      }
    }
    const line = scriptResult.pieceLines?.[i];
    if (line === undefined || line < 0) return;
    if (current.rb && ctrlRef.current) {
      const w = rbWhereOfLine(line); const rb = current.rb;
      if (w) { openFileInVsCode(rb.dir, w.file, w.line); showNotice(`VS Code: ${w.file}, строка ${w.line}`); }
      return;
    }
    if (current.rb) {
      const w = rbWhereOfLine(line);
      if (w) { setRbId(null); setTab("script"); setEditorView("rb"); setRbFocus({ ...w, tick: Date.now() }); return; }
    }
    const ta = textareaRef.current; if (!ta) return;
    const [start, end] = lineBounds(script, line);
    ta.focus(); ta.setSelectionRange(start, end);
  }
  function jumpToVar(varName: string) {
    // точка элемента комплекта: открываем «Файл Ruby» этого элемента на её строке
    const at = varName.indexOf("@");
    if (at > 0) {
      const name = varName.slice(0, at), elId = varName.slice(at + 1);
      const e = chain.elements.find((x) => x.c.id === elId);
      const ec = constructions.find((x) => x.id === elId);
      setHighlightedVar(varName);
      if (e && ec?.rb) {
        const w = rbWhereOfLine(e.result.строки[name], ec);
        if (w) {
          if (ctrlRef.current) { openFileInVsCode(ec.rb.dir, w.file, w.line); return; }
          setRbId(elId); setTab("script"); setEditorView("rb"); setRbFocus({ ...w, tick: Date.now() }); return;
        }
      }
      showNotice(`${name} — элемент «${ec?.name ?? elId}»`);
      return;
    }
    setHighlightedVar(varName);
    if (ctrlRef.current && openInVsCode(varName)) return;
    if (current.rb && !ctrlRef.current) { // код слева: файл Ruby, нужная часть раскрывается, строка подсвечивается
      const w = rbWhereOfVar(varName);
      if (w) { setRbId(null); setTab("script"); setEditorView("rb"); setRbFocus({ ...w, tick: Date.now() }); return; }
      // расчёта у переменной нет (например, прибавка не передана) — открываем первое место, где она упоминается
      const idx = current.script.split("\n").findIndex((l) => l.includes(varName));
      const w2 = idx >= 0 ? rbWhereOfLine(idx, current) : null;
      if (w2) { setRbId(null); setTab("script"); setEditorView("rb"); setRbFocus({ ...w2, tick: Date.now() }); return; }
    }
    if (editorView === "steps") {
      const el = stepsRootRef.current?.querySelector(`[data-step-var="${varName}"]`);
      if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const line = scriptResult.строки[varName];
    if (line === undefined) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const [start, end] = lineBounds(script, line);
    ta.focus();
    ta.setSelectionRange(start, end);
    scrollTextareaToOffset(start);
  }

  // Клик по чертежу: берём ВСЕ элементы под курсором. Один — сразу в код; несколько (совпавшие точки
  // и проходящие рядом линии) — выпадающий список, чтобы выбрать нужный.
  function setXf(key: string, f: (prev: Xf) => Xf) {
    setPieceXf((all) => {
      const mine = all[currentId] ?? EMPTY_XF;
      return { ...all, [currentId]: { ...mine, [key]: f(mine[key] ?? ZERO_XF) } };
    });
  }

  // координаты чертежа (см) под курсором; рядом с именованной точкой притягивается к ней
  function worldAt(cx: number, cy: number): { x: number; y: number } | null {
    const svg = canvasRef.current?.querySelector("svg");
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    const minx = Number(svg.getAttribute("data-minx")), miny = Number(svg.getAttribute("data-miny"));
    const sc = Number(svg.getAttribute("data-scale")), pad = Number(svg.getAttribute("data-pad"));
    if (!r.width || !vb || !Number.isFinite(sc) || !sc) return null;
    const k = vb.width / r.width; // svg-единиц в экранном пикселе
    const sx = (cx - r.left) * k, sy = (cy - r.top) * k;
    const wx = (sx - pad) / sc + minx, wy = (sy - pad) / sc + miny;
    let best: { x: number; y: number } | null = null, bd = 12 * k;
    for (const v of Object.values(scriptResult.переменные)) {
      const q = v as { x?: number; y?: number } | null;
      if (!q || typeof q !== "object" || typeof q.x !== "number" || typeof q.y !== "number" || "p1" in q) continue;
      const d = Math.hypot((q.x - wx) * sc, (q.y - wy) * sc);
      if (d < bd) { bd = d; best = { x: q.x, y: q.y }; }
    }
    return best ?? { x: wx, y: wy };
  }
  // подсказка под курсором: длина линии/кривой/контура детали, координаты точки
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const tipRaf = useRef(0);
  function handleCanvasMove(e: ReactMouseEvent<HTMLDivElement>) {
    if (grab || zoomPick || showGrading) { if (tip) setTip(null); return; }
    const cx = e.clientX, cy = e.clientY;
    if (tipRaf.current) return;
    tipRaf.current = requestAnimationFrame(() => {
      tipRaf.current = 0;
      const root = canvasRef.current;
      const f = (n: number) => (Math.round(n * 100) / 100).toString().replace(".", ",");
      const vars = scriptResult.переменные as Record<string, unknown>;
      const names: string[] = [];
      for (const el of document.elementsFromPoint(cx, cy)) {
        const g = el.closest("[data-var]");
        const n = g?.getAttribute("data-var");
        if (g && root?.contains(g) && n && !names.includes(n)) names.push(n);
      }
      const pts: string[] = [], lines: string[] = [], pcs: string[] = [];
      for (const n of names) {
        // деталь, записанная без присваивания переменной, называется по имени детали
        const v = vars[n] ?? scriptResult.pieces.find((pc) => pc.name.replace(/[^\wА-Яа-яЁё]/g, "_") === n);
        if (!v || typeof v !== "object") continue;
        const o = v as Record<string, unknown>;
        if (o.kind === "piece") pcs.push(`деталь «${(o as { name?: string }).name ?? n}»: контур ${f((o.outline as { length: number }).length)} см`);
        else if (typeof o.length === "number") lines.push(`${n}: длина ${f(o.length)} см` + (typeof o.angle1 === "number" && "p1" in o && !("center" in o) ? `, угол ${f(((o.angle1 as number) % 360 + 360) % 360)}°` : ""));
        else if (typeof o.x === "number" && typeof o.y === "number" && !("p1" in o)) pts.push(`${n}: x ${f(o.x)}; y ${f(o.y)}`);
      }
      const text = [...pts.slice(0, 2), ...lines.slice(0, 3), ...pcs.slice(0, 1)].join("\n");
      setTip((t) => (text ? (t && t.text === text && Math.abs(t.x - cx) < 2 && Math.abs(t.y - cy) < 2 ? t : { x: cx, y: cy, text }) : (t ? null : t)));
    });
  }

  function handleCanvasClick(e: ReactMouseEvent<HTMLDivElement>) {
    // построение из .rb: обычный клик → строка в VS Code, Ctrl+клик → шаг в левой панели; иначе наоборот (как раньше)
    ctrlRef.current = current.rb ? (codeTarget === "vscode") !== (e.ctrlKey || e.metaKey) : (e.ctrlKey || e.metaKey);
    if (rulerOn && !showGrading) { // линейка: клик по точке чертежа (притягивается) или по свободному месту
      const w = worldAt(e.clientX, e.clientY);
      if (w) setRuler((r) => (r && !r.b ? { a: r.a, b: w } : { a: w }));
      return;
    }
    if (zoomPick) { // выбор двух углов участка: кликать можно в любом месте чертежа
      const f = svgFrac(e.clientX, e.clientY);
      if (!f) return;
      if (!zoomPick.first) { setZoomPick({ first: f }); showNotice("Первый угол выбран. Кликните второй — противоположный угол участка."); return; }
      const first = zoomPick.first; setZoomPick(null); zoomToRect(first, f); return;
    }
    if (dropRef.current) return; // это отпускание кнопки после укладки детали
    // Деталь всё ещё держится (на случай, если нажатие не поймали) — клик кладёт её на место.
    if (grab) { setGrab(null); return; }
    // Клик по крупной точке в центре детали — взять деталь.
    const handle = (e.target as Element).closest("[data-piece-index]");
    if (handle) {
      const key = pieceKeyList[Number(handle.getAttribute("data-piece-index"))];
      if (key) {
        setPickMenu(null);
        jumpToPiece(Number(handle.getAttribute("data-piece-index")));
        setGrab({ key, mx: e.clientX, my: e.clientY, start: xfNow[key] ?? ZERO_XF });
        return;
      }
    }
    const root = canvasRef.current;
    const names: string[] = [];
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const g = el.closest("[data-var]");
      if (!g || !root || !root.contains(g)) continue;
      const n = g.getAttribute("data-var");
      if (n && !names.includes(n)) names.push(n);
    }
    if (names.length === 0) { setPickMenu(null); return; }
    if (names.length === 1) { setPickMenu(null); jumpToVar(names[0]); return; }
    // точки — первыми (их обычно и ищут), дальше линии и детали
    const isPt = (n: string) => kindOfVar(scriptResult.переменные[n]) === "точка";
    names.sort((a, b) => Number(isPt(b)) - Number(isPt(a)));
    setPickMenu({ x: e.clientX, y: e.clientY, names });
  }

  // Пока деталь "прилипла": следует за курсором; ←/→ поворачивают (Shift — 10°, Alt — 0.1°); Enter — положить; Esc — вернуть как было.
  useEffect(() => {
    if (!grab) return;
    const scale = baseScale * zoom;
    let raf = 0, lastX = grab.mx, lastY = grab.my;
    const apply = () => {
      raf = 0;
      setXf(grab.key, (cur) => ({ ...dragXf(grab.start, lastX - grab.mx, lastY - grab.my, scale), angle: cur.angle }));
    };
    const onMove = (ev: MouseEvent) => { lastX = ev.clientX; lastY = ev.clientY; if (!raf) raf = requestAnimationFrame(apply); };
    const onKey = (ev: KeyboardEvent) => {
      const step = rotationStep(ev.key, ev.shiftKey, ev.altKey);
      if (step !== 0) { ev.preventDefault(); setXf(grab.key, (cur) => rotateXf(cur, step)); }
      else if (ev.key === "Escape") { ev.preventDefault(); setXf(grab.key, () => grab.start); setGrab(null); }
      else if (ev.key === "Enter") { ev.preventDefault(); setGrab(null); }
    };
    const onDown = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      dropRef.current = true;
      setTimeout(() => { dropRef.current = false; }, 300);
      setGrab(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grab, baseScale, zoom, currentId]);

  // Когда впервые появились детали, у чертежа появилось поле вокруг — сдвигаем прокрутку, чтобы чертёж остался на виду.
  const scrolledFor = useRef<Set<string>>(new Set());
  useEffect(() => {
    const root = canvasRef.current;
    if (!root || !hasPieces || scrolledFor.current.has(currentId)) return;
    scrolledFor.current.add(currentId);
    root.scrollTo(FIELD, FIELD);
  }, [hasPieces, currentId, scriptSvg]);

  useEffect(() => {
    const p = pendingSelect.current;
    if (!p) return;
    pendingSelect.current = null;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(p.start, p.end);
    caretRef.current = p.end;
    scrollTextareaToOffset(p.start);
  }, [script]);

  // Подсветка найденного элемента прямо в SVG (сам SVG вставлен как сырой HTML, поэтому — через DOM напрямую)
  useEffect(() => {
    const root = canvasRef.current;
    if (!root) return;
    const items = root.querySelectorAll<SVGGElement>(".sv-item");
    items.forEach((item) => {
      const isHighlighted = item.getAttribute("data-var") === highlightedVar;
      const marks = item.querySelectorAll<SVGElement>(".sv-mark");
      marks.forEach((mark) => {
        // исходные цвет и толщина берём из самого чертежа (у линий построения — серый, у контура детали — цвет детали)
        if (mark.tagName === "circle") {
          if (!mark.hasAttribute("data-r0")) { mark.setAttribute("data-r0", mark.getAttribute("r") ?? "2.2"); mark.setAttribute("data-f0", mark.getAttribute("fill") ?? "#2f6f4f"); }
          mark.setAttribute("fill", isHighlighted ? "#c0392b" : mark.getAttribute("data-f0")!);
          mark.setAttribute("r", isHighlighted ? "4.5" : mark.getAttribute("data-r0")!);
        } else {
          if (!mark.hasAttribute("data-s0")) { mark.setAttribute("data-s0", mark.getAttribute("stroke") ?? "#8d9a94"); mark.setAttribute("data-w0", mark.getAttribute("stroke-width") ?? "1.1"); }
          mark.setAttribute("stroke", isHighlighted ? "#c0392b" : mark.getAttribute("data-s0")!);
          mark.setAttribute("stroke-width", isHighlighted ? String(Number(mark.getAttribute("data-w0")) + 1.6) : mark.getAttribute("data-w0")!);
        }
      });
    });
  }, [highlightedVar, scriptSvg]);

  // --- Ширина окон: левая колонка и правая полоска «Опции» тянутся мышью за границу (запоминается в браузере) ---
  const [leftW, setLeftW] = useState<number>(() => { try { return Number(localStorage.getItem("stroykroy.leftW")) || 420; } catch { return 420; } });
  // «Код снизу»: панель с настройками и кодом уходит под чертёж — удобно править длинные строки и сразу видеть результат
  const [codeBelow, setCodeBelow] = useState<boolean>(() => { try { const v = localStorage.getItem("stroykroy.codeBelow"); return v === null ? true : v === "1"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.codeBelow", codeBelow ? "1" : "0"); } catch { /* ok */ } }, [codeBelow]);
  // Панель кода внизу: её видно/скрыто отдельно от режима
  const [codeShown, setCodeShown] = useState<boolean>(() => { try { return localStorage.getItem("stroykroy.codeShown") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.codeShown", codeShown ? "1" : "0"); } catch { /* ok */ } }, [codeShown]);
  // Высота нижней панели кода: тянется за верхнюю границу
  const [codeH, setCodeH] = useState<number>(() => { try { return Math.max(160, Number(localStorage.getItem("stroykroy.codeH")) || 380); } catch { return 380; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.codeH", String(codeH)); } catch { /* ok */ } }, [codeH]);
  // «Только чертёж»: прячет левую колонку и правую полоску, остаётся чертёж с панелью над ним (запоминается в браузере)
  const [onlyDrawing, setOnlyDrawing] = useState<boolean>(() => { try { return localStorage.getItem("stroykroy.onlyDrawing") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.onlyDrawing", onlyDrawing ? "1" : "0"); } catch { /* ok */ } }, [onlyDrawing]);
  // правая панель (элементы изделия и опции) скрывается отдельно: слева код, посередине чертёж, а правая занимает место (запоминается в браузере)
  // печать и скачивание (PDF, DXF, PLT, размеры рулона) спрятаны во всплывающее меню «Печать»: в рабочей панели над чертежом лишнего не остаётся
  // «Значения переменных» (как в Леко): всплывающий список всего, что считает построение; клик — код с расчётом
  const [varsOpen, setVarsOpen] = useState(false);
  useEffect(() => {
    if (!varsOpen) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setVarsOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [varsOpen]);
  const rubyOfVar = (name: string): { where: string; text: string } | null => {
    const w = rbWhereOfVar(name);
    if (!w) return null;
    // текст строки показываем, только если она из главного файла (для частей require текст недоступен)
    let text = "";
    const idx = scriptResult.строки[name];
    const rb = current.rb;
    if (rb && idx !== undefined && current.source) {
      let i = Math.min(idx, rb.lineMap.length - 1); while (i >= 0 && !rb.lineMap[i]) i--;
      if (i >= 0) text = current.source.split("\n")[rb.lineMap[i] - 1] ?? "";
    }
    return { where: `${w.file}:${w.line}`, text };
  };
  const [printOpen, setPrintOpen] = useState(false);
  const printPopRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!printOpen) return;
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Element;
      if (printPopRef.current?.contains(t) || t.closest("[data-print-toggle]")) return;
      setPrintOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setPrintOpen(false); };
    document.addEventListener("mousedown", onDown); window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [printOpen]);
  const [hideRight, setHideRight] = useState<boolean>(() => { try { return localStorage.getItem("stroykroy.hideRight") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.hideRight", hideRight ? "1" : "0"); } catch { /* ok */ } }, [hideRight]);
  const [rightW, setRightW] = useState<number>(() => { try { return Number(localStorage.getItem("stroykroy.rightW")) || 210; } catch { return 210; } });
  useEffect(() => { try { localStorage.setItem("stroykroy.leftW", String(leftW)); localStorage.setItem("stroykroy.rightW", String(rightW)); } catch { /* ok */ } }, [leftW, rightW]);
  function dragWidth(e: ReactMouseEvent, start: number, sign: 1 | -1, min: number, max: number, set: (w: number) => void) {
    e.preventDefault();
    const x0 = e.clientX;
    const move = (ev: MouseEvent) => set(Math.max(min, Math.min(max, start + sign * (ev.clientX - x0))));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.style.cursor = ""; document.body.style.userSelect = ""; };
    document.body.style.cursor = "col-resize"; document.body.style.userSelect = "none";
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  }

  // Редактор кода: слева или отдельной панелью снизу (переключатель «Код снизу»)
  const renderEditor = () => (
    <>
                  <div style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
                    <span style={{ fontSize: 11, color: "#5a6b62" }}>Вид:</span>
                    {rbSet.length > 0 && <button onClick={() => setEditorView("rb")} style={{ fontWeight: editorView === "rb" ? "bold" : "normal" }}>Файл Ruby</button>}
                    <button onClick={() => setEditorView("steps")} style={{ fontWeight: editorView === "steps" ? "bold" : "normal" }}>Шаги</button>
                    <button onClick={() => setEditorView("code")} style={{ fontWeight: editorView === "code" ? "bold" : "normal" }}>Код (JS)</button>
                  </div>
                  {editorView === "steps" || editorView === "rb" ? (
                    null
                  ) : (
                    <p style={{ fontSize: 11.5, color: "#5a6b62" }}>
                      Пишете как в ваших <code>.rb</code>/<code>.ALG</code>-файлах, но на JS-синтаксисе
                      (<code>const имя = ...;</code> вместо <code>имя:=...;</code>, обычные <code>if/else</code> вместо{" "}
                      <code>если/то/иначе</code>). Каждая переменная верхнего уровня становится видимой на чертеже
                      автоматически. Мерки — <code>M.rz7</code>, <code>M.rz13</code> и т.д.
                    </p>
                  )}
                  {scriptWarnings.length > 0 && (
                    <div style={{ marginBottom: 8, background: "#fdecea", border: "1px solid #c0392b", borderRadius: 4, padding: "7px 9px" }}>
                      <div style={{ fontSize: 11.5, fontWeight: "bold", color: "#c0392b", marginBottom: 4 }}>
                        ⚠ Отмеченные в коде проблемные места ({scriptWarnings.length}):
                      </div>
                      {scriptWarnings.map((w, i) => (
                        <div key={i} style={{ fontSize: 11, color: "#8a2a1f", fontFamily: "monospace", lineHeight: 1.5 }}>{w}</div>
                      ))}
                    </div>
                  )}
                  {editorView === "rb" && rbSet.length > 1 && (
                    <div data-rb-tabs style={{ display: "flex", gap: 4, flexWrap: "wrap", margin: "0 0 6px" }}>
                      {rbSet.map((c) => {
                        const on = c.id === rbC.id;
                        const role = c.id === current.id ? "Основа" : chain.elements.find((e) => e.c.id === c.id)?.role ?? "Элемент";
                        return <button key={c.id} onClick={() => setRbId(c.id)} style={{ fontSize: 12, fontWeight: on ? "bold" : "normal", background: on ? "#e3f1e8" : undefined, border: "1px solid " + (on ? "#2f6f4f" : "#c7d6cd"), borderRadius: 4 }}>{role}: {codeOf(c)}</button>;
                      })}
                    </div>
                  )}
                  {editorView === "rb" && rbC.rb && rbC.source && (
                    <RbView key={rbC.id} source={rbC.source} segments={rbC.rb.segments} openLine={openRbLine} onEdit={applyRbEdit} focus={rbC.id === (rbId ?? rbC.id) ? rbFocus : null} />
                  )}
                  {editorView === "steps" && (
                    <StepsEditor
                      script={script} setScript={setScript} highlightedVar={highlightedVar} setHighlightedVar={setHighlightedVar}
                      varNames={Object.keys(scriptResult.переменные)} descriptions={OP_DESCRIPTIONS} rootRef={stepsRootRef}
                    />
                  )}
                  {editorView === "code" && (
                    <>
                  <style>{`
                    .leko-script-editor::selection { background: #ffd966; color: #1f2d28; }
                  `}</style>
                  <div
                    ref={mirrorRef}
                    aria-hidden="true"
                    style={{
                      position: "absolute", top: -99999, left: -99999, visibility: "hidden",
                      whiteSpace: "pre-wrap", wordWrap: "break-word", overflowWrap: "break-word",
                      fontFamily: "monospace", fontSize: 12.5, lineHeight: 1.5,
                      padding: 8, boxSizing: "border-box", border: "1px solid transparent",
                    }}
                  />
                  <textarea
                    ref={textareaRef}
                    className="leko-script-editor"
                    value={script}
                    onChange={(e) => setScript(e.target.value)}
                    onClick={handleTextareaCursor}
                    onKeyUp={handleTextareaCursor}
                    onSelect={handleTextareaCursor}
                    spellCheck={false}
                    style={{
                      width: "100%", minHeight: 480, fontFamily: "monospace", fontSize: 12.5,
                      border: scriptResult.ошибка ? "1px solid #c0392b" : "1px solid #c7d6cd",
                      borderRadius: 4, padding: 8, lineHeight: 1.5, resize: "vertical", boxSizing: "border-box",
                    }}
                  />
                    </>
                  )}
                  {scriptResult.ошибка && (
                    <div style={{ marginTop: 8, background: "#f7ecdd", borderLeft: "3px solid #8a5a2a", padding: "7px 9px", fontSize: 12 }}>
                      ⚠ {scriptResult.ошибка.message}
                    </div>
                  )}
                  
                  {editorView === "code" && (
                  <details open style={{ marginTop: 10 }}>
                    <summary style={{ fontSize: 11.5, cursor: "pointer", color: "#2f6f4f" }}>Доступные операторы</summary>
                    <p style={{ fontSize: 10.5, color: "#5a6b62", margin: "4px 0 6px" }}>
                      Клик — вставить заготовку строкой ниже того места, где стоит курсор (она выделится — сразу правьте значения). Наведите — подсказка, что оператор делает.
                    </p>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "4px 6px" }}>
                      {OPERATOR_DOCS.map((op) => (
                        <li key={op.name}>
                          <button
                            onClick={() => insertOperator(op)}
                            title={op.description}
                            style={{
                              fontFamily: "monospace", fontSize: 11.5, padding: "2px 7px",
                              background: "#eef3f0", border: "1px solid #c7d6cd", borderRadius: 3, cursor: "pointer",
                            }}
                          >
                            {op.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                  )}
    </>
  );

  return (
    <div style={{ display: "grid", gridTemplateColumns: onlyDrawing ? "minmax(0, 1fr)" : `${leftW}px 6px minmax(0, 1fr)`, gridTemplateRows: !onlyDrawing && codeBelow && codeShown ? `minmax(0, 1fr) ${codeH}px` : undefined, height: "100vh", fontFamily: "sans-serif" }}>
      {modalText && (
        <div data-modal style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div role="dialog" style={{ background: "#fff", borderRadius: 8, padding: 20, maxWidth: 520, boxShadow: "0 8px 30px rgba(0,0,0,.3)" }}>
            <div style={{ fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{modalText}</div>
            <div style={{ textAlign: "right", marginTop: 16 }}><button autoFocus onClick={() => setModalText(null)} style={{ fontSize: 14, padding: "4px 24px" }}>ОК</button></div>
          </div>
        </div>
      )}
      {shopModel && (
        <div data-model-shop-modal style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 1001, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div role="dialog" aria-label="Витрина модели" style={{ background: "#fff", borderRadius: 8, padding: 20, width: 560, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 8px 30px rgba(0,0,0,.3)" }}>
            <div style={{ fontSize: 16, fontWeight: "bold", marginBottom: 2 }}>Витрина модели {shopModel.code}</div>
            <div style={{ fontSize: 12.5, color: "#5a6b62", marginBottom: 12 }}>Это уйдёт на сайт как отдельный товар: название, цена, описание и фото — покупатель увидит именно эту модель.</div>
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Название на сайте</label>
            <input data-shop-title value={shopDraft.title} placeholder="Боди с воротником-стойкой" onChange={(e) => setShopDraft((d) => ({ ...d, title: e.target.value }))} style={{ width: "100%", boxSizing: "border-box", fontSize: 13, margin: "2px 0 10px" }} />
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Цена, ₽</label>
            <input data-shop-price value={shopDraft.price} inputMode="decimal" placeholder="300" onChange={(e) => setShopDraft((d) => ({ ...d, price: e.target.value }))} style={{ width: 160, boxSizing: "border-box", fontSize: 13, margin: "2px 0 10px" }} />
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Описание</label>
            <textarea data-shop-description value={shopDraft.description} rows={4} placeholder="Что за изделие, из какой ткани, для кого" onChange={(e) => setShopDraft((d) => ({ ...d, description: e.target.value }))} style={{ width: "100%", boxSizing: "border-box", fontSize: 13, margin: "2px 0 10px", fontFamily: "sans-serif" }} />
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Фото (до {SHOP_MAX_PHOTOS})</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0 8px" }}>
              {shopDraft.photos.map((src, i) => (
                <div key={i} style={{ position: "relative" }}>
                  <img src={src} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 4, border: "1px solid #d5e0d9", display: "block" }} />
                  <button onClick={() => setShopDraft((d) => ({ ...d, photos: d.photos.filter((_, j) => j !== i) }))} title="Убрать фото" style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: 10, border: 0, background: "#b03a2e", color: "#fff", cursor: "pointer", fontSize: 11, lineHeight: "20px", padding: 0 }}>×</button>
                </div>
              ))}
            </div>
            <input data-shop-photos type="file" accept="image/*" multiple onChange={(e) => { void addModelShopPhotos(e.target.files); e.currentTarget.value = ""; }} style={{ fontSize: 12 }} />
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Раздел</label>
                <select data-shop-section value={shopDraft.section} onChange={(e) => setShopDraft((d) => ({ ...d, section: e.target.value }))} style={{ width: "100%", fontSize: 13, margin: "2px 0 0" }}>
                  {SECTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Категория</label>
                <input data-shop-category value={shopDraft.category} placeholder="Боди" onChange={(e) => setShopDraft((d) => ({ ...d, category: e.target.value }))} style={{ width: "100%", boxSizing: "border-box", fontSize: 13, margin: "2px 0 0" }} />
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 18 }}>
              <button onClick={() => setShopModel(null)} style={{ fontSize: 14, padding: "4px 16px" }}>Отмена</button>
              <button data-model-shop-save disabled={!shopDraft.title.trim() || !(Number(String(shopDraft.price).replace(",", ".")) > 0)} onClick={saveModelShop} style={{ fontSize: 14, padding: "4px 18px", background: "#2f6f4f", color: "#fff", border: 0, borderRadius: 4, cursor: "pointer" }}>Сохранить и выставить</button>
            </div>
          </div>
        </div>
      )}
      <div style={{ padding: 16, overflowY: "auto", minWidth: 0, display: onlyDrawing ? "none" : undefined, gridRow: !onlyDrawing && codeBelow && codeShown ? "1" : undefined, gridColumn: !onlyDrawing && codeBelow && codeShown ? "1" : undefined, minHeight: 0, height: !onlyDrawing && codeBelow && codeShown ? "100%" : undefined }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <button onClick={() => setTab("script")} style={{ fontWeight: tab === "script" ? "bold" : "normal" }}>
            Скрипт
          </button>
          <button onClick={() => setTab("measurements")} style={{ fontWeight: tab === "measurements" ? "bold" : "normal" }}>
            Мерки и прибавки
          </button>
          <button data-tab="knitting" onClick={() => setTab("knitting")} style={{ fontWeight: tab === "knitting" ? "bold" : "normal" }} title="Плотность, петли и ряды по текущей выкройке; дальше — технология убавок и AYAB">
            Вязание
          </button>
          <button data-tab="catalog" onClick={() => setTab("catalog")} style={{ fontWeight: tab === "catalog" ? "bold" : "normal" }} title="Как каталог выглядит на сайте: раздел → категория → модель → дополнения">
            Каталог
          </button>
          <button data-tab="models" onClick={() => setTab("models")} style={{ fontWeight: tab === "models" ? "bold" : "normal" }} title="Сохранённые модели: набор алгоритмов, опций и прибавок с кодом АЛГОРИТМ_00001; галочка «В каталог на сайте»">
            Модели{models.length ? ` (${models.length})` : ""}
          </button>
        </div>

        {storeReady && tab !== "knitting" && <FolderWatch onFile={applyWatchedAlg} onCatalog={applyCatalogText} repoFiles={constructions.filter((c) => c.script).map((c) => c.repoFile).filter((f): f is string => !!f)} onPrune={pruneMissing} onModelsFile={() => void reloadModelsFile()} />}
        <input ref={algInputRef} type="file" accept=".alg,.ALG" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; const m = importModeRef.current; importModeRef.current = undefined; if (f) void importAlg(f, m); e.target.value = ""; }} />
        {tab === "catalog" && (
          <>
            <Catalog list={constructions} craft={catalogCraft} onCraft={setCatalogCraft} onOpen={openFromCatalog} onImport={(m) => { importModeRef.current = m; algInputRef.current?.click(); }} />
            <GitSync list={constructions} onChange={setConstructions} />
            <div style={{ marginTop: 16, paddingTop: 10, borderTop: "1px solid #dfe8e2" }}>
              <button data-publish onClick={publishCatalog} style={{ fontSize: 12.5 }} title="Один файл со всеми моделями каталога, их элементами и текстами построений — его будет читать сайт">⬇ Файл каталога для сайта (.json)</button>
            </div>
          </>
        )}

        {tab === "models" && (
          <ModelsPage models={models} onChange={setModels}
            craft={modelsCraft} onCraft={setModelsCraft} craftOfBase={craftOfBase}
            onOpen={(m) => { applyOrder(snapshotToOrderIn(m.snapshot), `Модель ${m.code} открыта (чертёж справа); «Сохранить» обновит её`); setOpenModelId(m.id); setPasteText(m.paramText?.trim() ? m.paramText : snapshotToParamText(m.snapshot)); }}
            openId={openModel?.id ?? null}
            onExport={(m) => downloadXlsx(m.snapshot, `${m.code}.xlsx`)}
            onImport={(f) => void importOrder(f)}
            onPublish={publishCatalog}
            onShop={openModelShop}
            shared={modelsShared}
            paste={{
              bases: constructions.filter((c) => (c.kind ?? "base") === "base").map(codeOf).sort(),
              current: orderBase ? codeOf(orderBase) : "",
              apply: applyParamText,
              saveModel: (t, asNew) => saveModel(t, asNew),
              openCode: openModel?.code ?? null,
              text: pasteText, setText: setPasteText,
              saveOrder: exportOrder,
            }} />
        )}

        {tab === "measurements" && (
          <>
            {(() => {
              const parts = [chain.own, ...chain.elements.map((e) => e.result)];
              const eases = parts.flatMap((r) => r.eases)
                .filter((e, i, a) => a.findIndex((x) => x.name === e.name) === i && e.min !== null && e.max !== null && e.min < e.max)
                .filter((e) => !userView || isMarked(e.name)); // «глазами пользователя» — только помеченные
              const allows = parts.flatMap((r) => r.allowances).filter((x, i, a) => x.name !== "seam_allowance" && a.findIndex((y) => y.name === x.name) === i);
              const specs = parts.flatMap((r) => r.specs ?? []);
              const seamMax = parts.flatMap((r) => r.allowances).find((x) => x.name === "seam_allowance")?.max ?? 10;
              const showSeam = hasPieces;
              if (!eases.length && !allows.length && !specs.length && !showSeam) return null;
              const setE = (name: string, v: number | null) => setEaseV((p) => { const c = { ...(p[current.id] ?? {}) }; if (v === null) delete c[name]; else c[name] = v; return { ...p, [current.id]: c }; });
              const setA = (name: string, v: number | null) => setAllowV((p) => { const c = { ...(p[current.id] ?? {}) }; if (v === null) delete c[name]; else c[name] = v; return { ...p, [current.id]: c }; });
              const reset = (e: { set: boolean }) => e.set;
              return (
                <details data-panel="script-eases" open style={{ marginBottom: 12, border: "1px solid #dfe8e2", borderRadius: 6, padding: "6px 8px" }}>
                  <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Прибавки и припуски построения (то, что увидит покупатель)</summary>
                  {eases.length > 0 && <div style={{ fontSize: 11.5, color: "#5a6b62", margin: "6px 0 2px" }}>Прибавки покупателя (ease): диапазон от и до задаёт построение</div>}
                  {eases.map((e) => (
                    <div key={e.name} data-script-ease={e.name} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <NumberField label={e.title + (e.unit ? ", " + e.unit : "")} code={userView ? undefined : `${(e.min ?? 0).toFixed(1)}…${(e.max ?? 0).toFixed(1)}`} hint={userView ? undefined : `от ${(e.min ?? 0).toFixed(1)} до ${(e.max ?? 0).toFixed(1)}${e.pattern !== null ? "; участок без прибавки " + e.pattern.toFixed(1) : ""}`}
                          value={Math.round((e.value ?? 0) * 10) / 10}
                          onChange={(v) => setE(e.name, Math.min(e.max ?? v, Math.max(e.min ?? v, v)))}
                          mark={userView ? undefined : markOf(e.name)} />
                      </div>
                      {reset(e) && <button onClick={() => setE(e.name, null)} title="Вернуть значение по умолчанию" style={{ fontSize: 11 }}>↺</button>}
                    </div>
                  ))}
                  {(showSeam || allows.length > 0) && <div style={{ fontSize: 11.5, color: "#5a6b62", margin: "8px 0 2px" }}>Припуски: от 0 до предела построения (0 у основного — то же, что снять галочку «Припуски на швы» над чертежом)</div>}
                  {showSeam && (
                    <div data-script-allowance="seam_allowance" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <NumberField label="Припуск на швы, см" code={`0…${seamMax}`} hint={`основной припуск; от 0 до ${seamMax}`} value={showAllowance ? seamCustom : 0}
                          onChange={(v) => { if (v <= 0) setShowAllowance(false); else { setSeamCustom(Math.min(seamMax, v)); setShowAllowance(true); } }} />
                      </div>
                    </div>
                  )}
                  {allows.map((a) => (
                    <div key={a.name} data-script-allowance={a.name} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <NumberField label={a.title + ", см"} code={`0…${a.max}`} hint={`от 0 до ${a.max}`} value={Math.round((a.value ?? 0) * 100) / 100}
                          onChange={(v) => setA(a.name, Math.min(a.max, Math.max(0, v)))} />
                      </div>
                      {a.set && <button onClick={() => setA(a.name, null)} title="Вернуть значение по умолчанию" style={{ fontSize: 11 }}>↺</button>}
                    </div>
                  ))}
                  {specs.length > 0 && <div style={{ fontSize: 11.5, color: "#5a6b62", margin: "8px 0 2px" }}>Размеры готового изделия (spec) — считаются, не меняются</div>}
                  {specs.map((x) => (
                    <div key={x.name} data-script-spec={x.name} style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, borderBottom: "1px dotted #d5e0d9", padding: "2px 0" }}>
                      <span>{x.title}</span><b>{(Math.round(x.value * 100) / 100).toString().replace(".", ",")} {x.unit}</b>
                    </div>
                  ))}
                </details>
              );
            })()}
            <div style={{ marginBottom: 12 }}>
              {!figKid && figWomen && (<>
              <label style={{ fontSize: 12, color: "#2f6f4f", fontWeight: 600, display: "block", marginBottom: 3 }}>
                Типовая фигура женщин
              </label>
              <select
                data-figure-select value={figure?.id ?? ""}
                onChange={(e) => { const f = getStandardFigure(e.target.value); if (f) { rememberFig("women", f.id); setM({ ...f.measurements }); setGirths("full"); setBody({ height: f.height, bust: f.bust }); } }}
                style={{ width: "100%", fontSize: 13, padding: "4px 6px", borderRadius: 4, border: "1px solid #c7d6cd" }}
              >
                <option value="" disabled={figure !== null}>{figure ? "— выберите другую —" : "Свои мерки (изменены вручную)"}</option>
                {STANDARD_FIGURE_GROUPS.map((g) => (
                  <optgroup key={g.group} label={g.title}>
                    {g.figures.map((f) => <option key={f.id} value={f.id}>{myFigs.women === f.id ? "★ " : ""}{f.id}</option>)}
                  </optgroup>
                ))}
              </select>
              <div style={{ fontSize: 10.5, color: "#7a8a82", marginTop: 2 }}>★ — ваш размер по умолчанию: подставляется сам при открытии</div>
              </>)}
              {!figKid && figMen && (<>
              <label style={{ fontSize: 12, color: "#2f6f4f", fontWeight: 600, display: "block", margin: `${figWomen ? 8 : 0}px 0 3px` }}>
                Типовая фигура мужчин (ГОСТ 17521-72, особо большие размеры и ростовки)
              </label>
              <select
                data-men-figure-select value={findMenFigure(M as unknown as Record<string, number>)?.id ?? ""}
                onChange={(e) => { const f = getMenFigure(e.target.value); if (f) { rememberFig("men", f.id); setM({ ...f.measurements } as unknown as Measurements); setGirths("full"); setBody({ height: f.height, bust: f.chest }); } }}
                style={{ width: "100%", fontSize: 13, padding: "4px 6px", borderRadius: 4, border: "1px solid #c7d6cd" }}
                title="В ГОСТ 17521-72 величины даны только для особо больших размеров и ростов; обычные фигуры мужчин — в ОСТ 17-325-86"
              >
                <option value="">— не выбрана —</option>
                {MEN_FIGURE_GROUPS.map((g) => (
                  <optgroup key={g.height} label={g.title}>
                    {g.figures.map((f) => <option key={f.id} value={f.id}>{myFigs.men === f.id ? "★ " : ""}{f.id}</option>)}
                  </optgroup>
                ))}
              </select>
              </>)}
              {figKid && figMen && (<>
              <label style={{ fontSize: 12, color: "#2f6f4f", fontWeight: 600, display: "block", margin: "0 0 3px" }}>
                Типовая фигура мальчиков (ГОСТ 17917-86)
              </label>
              <select
                data-boy-figure-select value={findBoyFigure(M as unknown as Record<string, number>)?.id ?? ""}
                onChange={(e) => { const f = getBoyFigure(e.target.value); if (f) { rememberFig("boys", f.id); setM({ ...f.measurements } as unknown as Measurements); setGirths("full"); setBody({ height: f.height, bust: f.chest }); } }}
                style={{ width: "100%", fontSize: 13, padding: "4px 6px", borderRadius: 4, border: "1px solid #c7d6cd" }}
                title="Мерки из таблицы 5 ГОСТ 17917-86 получены распознаванием скана; сомнительные ячейки стоит сверить по стандарту"
              >
                <option value="">— не выбрана —</option>
                {BOY_FIGURE_GROUPS.map((g) => (
                  <optgroup key={g.height} label={g.title}>
                    {g.figures.map((f) => <option key={f.id} value={f.id}>{myFigs.boys === f.id ? "★ " : ""}{f.id}</option>)}
                  </optgroup>
                ))}
              </select>
              </>)}
              {figKid && figWomen && (<>
              <label style={{ fontSize: 12, color: "#2f6f4f", fontWeight: 600, display: "block", margin: `${figMen ? 8 : 0}px 0 3px` }}>
                Типовая фигура девочек (ГОСТ 17916-86)
              </label>
              <select
                data-girl-figure-select value={findGirlFigure(M as unknown as Record<string, number>)?.id ?? ""}
                onChange={(e) => { const f = getGirlFigure(e.target.value); if (f) { rememberFig("girls", f.id); setM({ ...f.measurements } as unknown as Measurements); setGirths("full"); setBody({ height: f.height, bust: f.chest }); } }}
                style={{ width: "100%", fontSize: 13, padding: "4px 6px", borderRadius: 4, border: "1px solid #c7d6cd" }}
              >
                <option value="">— не выбрана —</option>
                {GIRL_FIGURE_GROUPS.map((g) => (
                  <optgroup key={g.height} label={g.title}>
                    {g.figures.map((f) => <option key={f.id} value={f.id}>{myFigs.girls === f.id ? "★ " : ""}{f.id}</option>)}
                  </optgroup>
                ))}
              </select>
              </>)}
              {stdFig && stdFig.uncertainKeys.length > 0 && (
                <div data-warn-panel style={{ margin: "8px 0", padding: "6px 8px", background: "#fff1dc", borderLeft: "3px solid #e08a1e", borderRadius: 4, fontSize: 11.5 }}>
                  <b>Фигура {stdFig.id}: сомнительных значений — {stdFig.uncertainKeys.length}.</b> Они распознаны со скана стандарта неуверенно — сверьте с таблицей:
                  <ul style={{ margin: "4px 0 0", paddingLeft: 16 }}>
                    {stdFig.uncertainKeys.map((k) => (
                      <li key={k}>рз{k.replace("rz", "")} {kidMeasurementName(k) ?? k}: <b>{String(stdFig.measurements[k]).replace(".", ",")}</b> см</li>
                    ))}
                  </ul>
                </div>
              )}

            </div>
            <details data-panel="grading" style={{ marginBottom: 10, border: "1px solid #c7d6cd", borderRadius: 4, padding: "4px 8px", background: "#f7faf8" }}>
              <summary style={{ fontSize: 12, fontWeight: 600, color: "#2f6f4f", cursor: "pointer" }}>Градация — несколько размеров сразу</summary>
              <div style={{ fontSize: 11, color: "#5a6b62", marginBottom: 4 }}>
                Отметьте размеры (рост-грудь-бёдра): они строятся одновременно на одном чертеже, каждый своим цветом, от общей точки отсчёта. Остальные опции берутся те же, что выбраны справа. До 10 размеров.
                {gradingIds.length > 0 && <> Выбрано: {gradingIds.length}. <button data-grading-clear onClick={() => setGradingIds([])} style={{ fontSize: 10.5 }}>снять все</button></>}
              </div>
              <div style={{ maxHeight: 280, overflowY: "auto", background: "#fff", border: "1px solid #dfe8e2", padding: 4 }}>
                <div style={{ fontSize: 10.5, color: "#7a8a82", margin: "0 0 4px 2px" }}>
                  столбцы — обхват груди, строки — рост; наведите на галочку, чтобы увидеть полный размер
                </div>
                {GRADING_GROUPS.map((g) => {
                  const heights = [...new Set(g.figures.map((f) => f.height))].sort((a, b) => a - b);
                  const busts = [...new Set(g.figures.map((f) => f.bust))].sort((a, b) => a - b);
                  const by = new Map<string, typeof g.figures>();
                  for (const f of g.figures) { const k = `${f.height}-${f.bust}`; by.set(k, [...(by.get(k) ?? []), f]); }
                  const multi = g.figures.length > by.size; // на одну «рост-грудь» несколько фигур (разная талия)
                  return (
                    <div key={g.key} style={{ marginBottom: 6 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, margin: "3px 0" }}>{g.title}</div>
                      <table style={{ borderCollapse: "collapse", fontSize: 11, tableLayout: multi ? "auto" : "fixed" }}>
                        <thead>
                          <tr>
                            <th style={{ width: 32, padding: "1px 4px 1px 0", color: "#7a8a82", fontWeight: 400, textAlign: "right" }}>рост</th>
                            {busts.map((b) => (
                              <th key={b} style={multi ? { padding: "1px 3px", color: "#7a8a82", fontWeight: 400, textAlign: "center" } : { width: 24, padding: "1px 0", color: "#7a8a82", fontWeight: 400, textAlign: "center" }}>{b}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {heights.map((h) => (
                            <tr key={h}>
                              <td style={{ padding: "1px 4px 1px 0", color: "#5a6b62", textAlign: "right" }}>{h}</td>
                              {busts.map((b) => {
                                const fs = by.get(`${h}-${b}`) ?? [];
                                return (
                                  <td key={b} style={{ textAlign: "center", padding: "1px 0" }}>
                                    {fs.length > 0 && (
                                      <span style={{ display: "inline-flex", flexWrap: "wrap", justifyContent: "center", gap: 1 }}>
                                        {fs.map((f) => (
                                          <input key={f.gid} type="checkbox" title={f.id} data-grading-size={f.gid} checked={gradingIds.includes(f.gid)}
                                            onChange={(e) => setGradingIds((ids) => e.target.checked ? (ids.length >= 10 ? ids : [...ids, f.gid]) : ids.filter((x) => x !== f.gid))} />
                                        ))}
                                      </span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </details>
            <div style={{ display: "flex", gap: 6, marginBottom: 8, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "#5a6b62" }}>Вид:</span>
              <button onClick={() => setUserView(false)} style={{ fontWeight: !userView ? "bold" : "normal" }}>Конструктор</button>
              <button onClick={() => setUserView(true)} style={{ fontWeight: userView ? "bold" : "normal" }} title="Только то, что отмечено галочками, — как увидит пользователь">Пользователь</button>
            </div>
            {!userView ? (
              <p style={{ fontSize: 11.5, color: "#5a6b62", marginTop: 0 }}>
                Размерные признаки{stdFig ? ` типовой фигуры ${stdFig.id} (ГОСТ)` : " по ЕМКО СЭВ (типовая женская фигура 164-96-104)"}. Меняйте значения — чертёж перестраивается.
                <b> Галочка слева</b> — показывать это поле пользователю; пометка записывается в код оператором <code>userInputs([...])</code>
                и её можно править в «Скрипте».{marked === null && " Сейчас в коде пометок нет — пользователю показывается всё."}
              </p>
            ) : (
              <p style={{ fontSize: 11.5, color: "#5a6b62", marginTop: 0 }}>
                Так форму увидит пользователь: только помеченные поля. {marked !== null && `Отмечено: ${marked.filter((k) => ALL_FIELD_KEYS.includes(k)).length}.`}
              </p>
            )}
            {(() => {
              const mk = (k: string) => (userView ? undefined : { checked: isMarked(k), onToggle: () => toggleMark(k) });
              // у типовой фигуры детей/мужчин (ГОСТ) в списке все её признаки, а не только женский набор ЕМКО
              // рост и обхват груди — первые строки списка, как на сайте; сверху остаётся только выбор типового размера
              const otherKeys: string[] = Array.from(new Set<string>([
                ...(MEASUREMENT_ORDER as string[]),
                ...(stdFig ? Object.keys(stdFig.measurements) : []),
                ...(figure ? Object.keys(figure.measurements) : []),
                ...Object.keys(M as unknown as Record<string, number>),
              ])).filter((k) => k !== "rz1" && k !== "rz16");
              otherKeys.sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
              // показываем только признаки, которые есть в ОСТ/ЕМКО (имена есть) — без «самодельных» номеров
              const measureKeys: string[] = ["rz1", "rz16", ...otherKeys].filter((k) => (MEASUREMENT_INFO as Record<string, unknown>)[k] !== undefined || ostName(k) !== undefined);
              const measures = measureKeys.filter((k) => !userView || isMarked(k as never));
              const groups = USER_EASE_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => !userView || isMarked(k)) })).filter((g) => g.keys.length > 0);
              if (userView && measures.length === 0 && groups.length === 0) {
                return <p style={{ fontSize: 12, color: "#8a5a2a" }}>Ничего не отмечено — пользователь не увидит ни одного поля. Отметьте нужные галочками на виде «Конструктор».</p>;
              }
              const secKeys = [...(measures.length > 0 ? ["Мерки"] : []), ...groups.map((g) => g.title)];
              const head = (key: string, title: string, n: number) => (
                <h2 onClick={() => setCollapsedAll({ ...collapsed, [key]: !collapsed[key] })} title="Свернуть / развернуть блок"
                  style={{ fontSize: 13, color: "#2f6f4f", cursor: "pointer", userSelect: "none", display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 12, display: "inline-block" }}>{collapsed[key] ? "▸" : "▾"}</span>{title}{collapsed[key] ? <span style={{ fontSize: 11, color: "#8a9a92", fontWeight: 400 }}>({n})</span> : null}
                </h2>
              );
              return (
                <>
                  <div style={{ display: "flex", gap: 6, margin: "4px 0" }}>
                    <button style={{ fontSize: 11.5 }} onClick={() => setCollapsedAll(Object.fromEntries(secKeys.map((k) => [k, true])))}>свернуть все</button>
                    <button style={{ fontSize: 11.5 }} onClick={() => setCollapsedAll({})}>развернуть все</button>
                  </div>
                  {measures.length > 0 && head("Мерки", "Мерки, см", measures.length)}
                  {!collapsed["Мерки"] && measures.map((k) => {
                    // рост и обхват груди — обычные строки списка; они же задают настройки запуска (height/bust)
                    const isH = k === "rz1";
                    const isB = k === "rz16";
                    const mv = (M as unknown as Record<string, number>)[k];
                    const val = isH && mv === undefined ? body.height : isB && mv === undefined ? body.bust : mv;
                    // подписи как на сайте: просто «Рост» и «Обхват груди»
                    const label = k === "rz1" ? "Рост" : k === "rz16" ? "Обхват груди"
                      : ((MEASUREMENT_INFO as Record<string, { name: string }>)[k]?.name ?? ostName(k) ?? kidMeasurementName(k) ?? k);
                    const setVal = (v: number) => {
                      if (isH) setBody((b) => ({ ...b, height: v }));
                      if (isB) setBody((b) => ({ ...b, bust: v }));
                      setM({ ...M, [k]: v } as unknown as Measurements);
                    };
                    return (
                      <NumberField
                        key={k} label={label} code={`рз${k.replace("rz", "")}`}
                        value={val} onChange={setVal} mark={mk(k as never)} warn={warnKeys.has(k) ? warnText : undefined}
                      />
                    );
                  })}
                  {groups.map((g) => (
                    <div key={g.title}>
                      {head(g.title, `${g.title}, см`, g.keys.length)}
                      {!collapsed[g.title] && g.keys.map((k) => (
                        <NumberField
                          key={k} label={EASE_INFO[k]!.name} code={userView ? undefined : EASE_INFO[k]!.hint}
                          value={P[k]} onChange={(v) => setP({ ...P, [k]: v })} mark={mk(k)}
                          onActive={(on) => setActiveEase((cur) => (on ? k : cur === k ? null : cur))}
                        />
                      ))}
                    </div>
                  ))}
                </>
              );
            })()}
            <button
              onClick={() => {
                setM({ ...DEFAULT_MEASUREMENTS_W_164_96_104 }); setP({ ...DEFAULT_EASES });
                setInputVals((prev) => { const n = { ...prev }; delete n[currentId]; return n; }); // и опции построения
              }}
              style={{ marginTop: 12, fontSize: 12 }}
            >
              ↺ вернуть значения по умолчанию
            </button>
          </>
        )}

        {tab === "knitting" && (
          <>
            {knitNotes.length > 0 && (
              <div style={{ margin: "2px 0 8px", padding: "6px 9px", background: "#fff8e6", borderLeft: "3px solid #e0a400", borderRadius: 4, fontSize: 12.5, lineHeight: 1.45 }} data-kn-notes>
                <b style={{ display: "block", marginBottom: 3 }}>Инструкция</b>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {knitNotes.map((n, i) => (
                    <li key={`${i}-${n}`}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
            {scriptResult.inputs.some((i) => !i.option) && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", margin: "2px 0 8px", fontSize: 12 }}>
                {scriptResult.inputs.filter((i) => !i.option).map((inp) => (
                  <label key={inp.name} style={{ display: "flex", gap: 6, alignItems: "center" }} title={`по умолчанию ${inp.default}`}>
                    <span>{inp.name}</span>
                    <input
                      type="number"
                      step="any"
                      value={inp.value}
                      style={{ width: 76, fontSize: 12, padding: "2px 4px" }}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setInputVals((prev) => ({ ...prev, [currentId]: { ...(prev[currentId] ?? {}), [inp.name]: v } }));
                      }}
                    />
                  </label>
                ))}
                {curInputs && (
                  <button style={{ fontSize: 11 }} onClick={() => setInputVals((prev) => { const n = { ...prev }; delete n[currentId]; return n; })}>
                    ↺
                  </button>
                )}
              </div>
            )}
            {craftOf(current) === "knit" ? (
              <KnittingTab pieces={scriptResult.pieces} title={current.name} constructionId={currentId} script={script} />
            ) : (
              <div data-kn-sew-block style={{ margin: "12px 0", padding: "12px 14px", border: "1px solid #e0c27a", background: "#fff8e6", borderRadius: 6, fontSize: 13, lineHeight: 1.5 }}>
                <b>Это швейная или трикотажная выкройка — машинное вязание по ней недоступно.</b>
                <div style={{ marginTop: 4 }}>
                  Чтобы открыть вкладку «Вязание», переключите тип изделия на <b>«Вязаное на машине»</b> вверху
                  вкладки «Скрипт».
                </div>
              </div>
            )}
          </>
        )}

        {tab === "script" && (
          <>
            <div style={{ fontSize: 11, color: "#5a6b62", marginBottom: 4 }}>Построение:</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              <select
                value={currentId}
                onChange={(e) => setCurrentId(e.target.value)}
                style={{ flex: 1, fontSize: 12.5, padding: "4px 6px", borderRadius: 4, border: "1px solid #c7d6cd" }}
              >
                {[...constructions].sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true, sensitivity: "base" })).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <button onClick={addConstruction} title="Новое построение">+ новое</button>
              <label style={{ cursor: "pointer", fontSize: 12.5, padding: "3px 8px", border: "1px solid #c7d6cd", borderRadius: 4, background: "#f4f7f5" }} title="Перевести файл .ALG (язык Leko) на наш язык и открыть как новое построение">
                ⇪ Импорт .ALG
                <input type="file" accept=".alg,.ALG" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void importAlg(f); e.target.value = ""; }} />
              </label>
              {current.source && (
                <button data-retranslate onClick={() => { if (!window.confirm("Заново перевести построение из исходного файла .ALG новым переводчиком? Ваши правки в тексте будут потеряны.")) return; const r = leko.algToScript(current.source!, { title: current.name, inputsAsConstants: true }); patchCurrent({ script: r.script }); showNotice("Построение переведено заново."); }}
                  title="Применить к этому построению последние улучшения переводчика без повторной загрузки файла">↻ перевести заново</button>
              )}
            </div>

            <div data-top-craft-bar style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", margin: "2px 0 8px", fontSize: 12.5 }}>
              <span style={{ color: "#5a6b62" }}>Тип изделия:</span>
              {(["sew", "knit"] as const).map((k) => (
                <button
                  key={k}
                  data-top-craft={k}
                  onClick={() => patchCurrent({ craft: k })}
                  style={{
                    fontSize: 12.5,
                    padding: "3px 10px",
                    borderRadius: 5,
                    border: "1px solid " + (craftOf(current) === k ? "#2f6f4f" : "#c7d6cd"),
                    background: craftOf(current) === k ? "#dff0e5" : "#fff",
                    fontWeight: craftOf(current) === k ? "bold" : "normal",
                    cursor: "pointer",
                  }}
                >
                  {k === "sew" ? "Швейное / трикотаж" : "Вязаное на машине"}
                </button>
              ))}
              <span style={{ color: "#7a8a82", fontSize: 11 }}>меняет каталог и доступ к вкладке «Вязание»</span>
            </div>

            <details data-panel="all-inputs" style={{ marginBottom: 8, border: "1px solid #c7d6cd", borderRadius: 4, padding: "4px 8px", background: "#f9fbfa" }}>
              <summary style={{ fontSize: 12, cursor: "pointer", fontWeight: "bold" }}>Параметры ({scriptResult.inputs.length})</summary>
              <div style={{ fontSize: 10.5, color: "#7a8a82", margin: "4px 0" }}>любой параметр из построения: имя — значение; в подсказке название и значение по умолчанию; зелёные имена — опции</div>
              <div style={{ maxHeight: 320, overflowY: "auto", columnCount: 2, columnGap: 12 }}>
                {(() => {
                  // номера — по возрастанию (opt_1, opt_2, …), словесные — по алфавиту
                  const num = /^(.*?)(\d+)$/;
                  return [...scriptResult.inputs].sort((a, b) => {
                    const ma = num.exec(a.name), mb = num.exec(b.name);
                    if (ma && mb) {
                      if (ma[1] !== mb[1]) return ma[1].localeCompare(mb[1], "ru");
                      return Number(ma[2]) - Number(mb[2]);
                    }
                    if (ma) return -1;
                    if (mb) return 1;
                    return a.name.localeCompare(b.name, "ru");
                  }).map((inp) => (
                  <label key={inp.name} style={{ fontSize: 11, display: "flex", justifyContent: "space-between", gap: 4, alignItems: "center", breakInside: "avoid", padding: "1px 0" }}
                    title={`${inp.title ?? inp.name}${inp.option ? " · опция" : ""}; по умолчанию ${String(inp.default)}`}>
                    <span style={{ color: inp.option ? "#2f6f4f" : "#444" }}>{inp.name.replace(/^opt_/, "par_")}</span>
                    <input type="number" step="any" value={inp.value} style={{ width: 64 }}
                      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setInputVals((prev) => ({ ...prev, [currentId]: { ...(prev[currentId] ?? {}), [inp.name]: v } })); }} />
                  </label>
                )); })()}
              </div>
              {curInputs && <button style={{ fontSize: 11, marginTop: 6 }} onClick={() => setInputVals((prev) => { const n = { ...prev }; delete n[currentId]; return n; })}>↺ вернуть значения по умолчанию</button>}
            </details>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              <label style={{ fontSize: 11.5, display: "flex", alignItems: "center", gap: 4 }} title="Основа — само изделие; рукав, воротник и т.п. — элементы, которые подключаются к основе и получают от неё длины срезов (export_/import_)">
                Это:
                <select data-kind value={curKind} onChange={(e) => { const k = e.target.value as ElementKind; patchCurrent({ kind: k === "base" ? undefined : k }); }} style={{ fontSize: 11.5 }}>
                  {(Object.keys(KIND_TITLES) as ElementKind[]).map((k) => <option key={k} value={k}>{KIND_TITLES[k]}</option>)}
                </select>
              </label>
              <button onClick={renameConstruction} style={{ fontSize: 11.5 }}>✎ переименовать</button>
              <button onClick={deleteConstruction} style={{ fontSize: 11.5 }}>✕ удалить</button>
              {currentId === EMKO_BUILTIN_ID && (
                <button onClick={updateBuiltinToLatest} style={{ fontSize: 11.5 }} title="Заменить на последнюю версию встроенного построения ЕМКО СЭВ (правки будут потеряны)">
                  ⟳ обновить до последней версии
                </button>
              )}
            </div>

            <SketchPanel
              isBase={curKind === "base"}
              sketch={current.sketch}
              onChange={(sk) => patchCurrent({ sketch: sk })}
          saveName={imageNameFor(current)}
          saveWarning={current.id === EMKO_BUILTIN_ID ? "Это встроенное построение («ЕМКО СЭВ — платье»), а не алгоритм из папки. Выберите в списке слева нужный алгоритм (например, JBD41001) — тогда рисунок сохранится как images/JBD41001.png." : undefined}
              roles={curKind === "base" ? ELEMENT_ROLES.filter((r) => sketchElements(r.kind).length > 0).map((r) => ({ kind: r.kind, title: r.title })) : []}
              elementKind={curKind === "base" ? undefined : curKind}
              options={scriptResult.inputs.filter((i) => i.option).map((i) => ({ name: i.name, title: i.title ?? i.name, values: i.values }))}
              buildPieces={curKind === "base" ? () => {
                // для силуэта нужен только контур: припуски не считаем (в разы быстрее), опции — текущие
                const zero = Object.fromEntries(chain.own.allowances.map((a) => [a.name, 0]));
                const st = { ...runSettings, allowanceValues: zero };
                const r = leko.runLekoScript(current.script, M, P, { ...(effVals[currentId] ?? {}), seam_allowance: 0 }, undefined, st);
                if (r.ошибка) throw new Error(r.ошибка.message + (r.ошибка.line ? " (строка скрипта " + r.ошибка.line + ")" : ""));
                return r.pieces;
              } : undefined}
              candidates={curKind === "base" ? ELEMENT_ROLES.flatMap((r) => sketchElements(r.kind).map((e) => ({ kind: r.kind, id: e.id, name: e.name, sketch: e.sketch }))) : []}
              notify={showNotice}
            />
            {curKind !== "base" && (
              <details data-panel="element-photos" style={{ marginBottom: 8, border: "1px solid #c7d6cd", borderRadius: 4, padding: "4px 8px", background: "#f9fbfa" }} open={(current.photos?.length ?? 0) > 0}>
                <summary style={{ fontSize: 12, cursor: "pointer", fontWeight: "bold" }}>Фото для сайта{(current.photos?.length ?? 0) > 0 ? `: ${current.photos!.length}` : " (нет)"}</summary>
                <div style={{ fontSize: 11.5, marginTop: 6 }}>
                  <div style={{ color: "#5a6b62" }}>Когда покупатель выберет этот элемент, в галерее товара покажутся эти фото вместо фото основы (до {SHOP_MAX_PHOTOS}; первое — главное).</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                    {(current.photos ?? []).map((ph, i) => (
                      <div key={i} data-element-photo={i} style={{ position: "relative", width: 72 }}>
                        <img src={ph} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 4, border: "1px solid #c7d6cd", display: "block" }} />
                        <div style={{ fontSize: 10, color: "#5a6b62", textAlign: "center" }}>{dataUrlKb(ph)} КБ</div>
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <button disabled={i === 0} title="Сделать главным" style={{ fontSize: 10, padding: "0 4px" }}
                            onClick={() => { const a = [...(current.photos ?? [])]; const [x] = a.splice(i, 1); a.unshift(x); patchCurrent({ photos: a }); }}>★</button>
                          <button title="Убрать фото" style={{ fontSize: 10, padding: "0 4px" }}
                            onClick={() => patchCurrent({ photos: (current.photos ?? []).filter((_, j) => j !== i) })}>✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {(current.photos?.length ?? 0) < SHOP_MAX_PHOTOS && (
                    <label style={{ display: "inline-block", marginTop: 4 }}>
                      <span style={{ fontSize: 12, padding: "3px 8px", border: "1px solid #c7d6cd", borderRadius: 4, background: "#f4f7f5", cursor: "pointer" }}>＋ Добавить фото</span>
                      <input data-element="photo-input" type="file" accept="image/*" multiple style={{ display: "none" }}
                        onChange={(e) => { void addElementPhotos(e.target.files); e.target.value = ""; }} />
                    </label>
                  )}
                </div>
              </details>
            )}

            {curKind === "base" && (
              <details data-panel="catalog-meta" style={{ marginBottom: 8, border: "1px solid #c7d6cd", borderRadius: 4, padding: "4px 8px", background: "#f9fbfa" }}>
                <summary style={{ fontSize: 12, cursor: "pointer", fontWeight: "bold" }}>Куда в каталог (по умолчанию для моделей){current.category ? `: ${MODES.find((m) => m.id === modeOf(current))!.title} › ${current.section ?? SECTIONS[0]} › ${current.category}` : " (не указано)"}</summary>
                <div style={{ display: "grid", gap: 6, marginTop: 6, fontSize: 11.5 }}>
                  {catalogLocked && <div data-note="catalog-locked" style={{ background: "#eef5f0", border: "1px solid #c7d6cd", borderRadius: 4, padding: "3px 6px", color: "#3d5a49" }}>Эти настройки заданы в файле каталог.txt — здесь только просмотр. Менять их нужно там. Фото, видимые опции и схему связей можно менять здесь.</div>}
                  <label>Каталог
                    <select data-meta="craft" value={craftOf(current)} onChange={(e) => patchCurrent({ craft: e.target.value as "sew" | "knit" })} style={{ width: "100%", fontSize: 12 }}>
                      <option value="sew">Швейное (включая трикотаж)</option>
                      <option value="knit">Вязаное на машине</option>
                    </select>
                  </label>
                  <label>Тип изделия
                    <select data-meta="mode" disabled={catalogLocked} value={modeOf(current)} onChange={(e) => patchCurrent({ mode: e.target.value as "ready" | "constructor" })} style={{ width: "100%", fontSize: 12 }}>
                      {MODES.map((m) => <option key={m.id} value={m.id}>{m.title} — {m.hint}</option>)}
                    </select>
                  </label>
                  <label>Раздел
                    <select data-meta="section" disabled={catalogLocked} value={current.section ?? SECTIONS[0]} onChange={(e) => patchCurrent({ section: e.target.value })} style={{ width: "100%", fontSize: 12 }}>
                      {SECTIONS.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  </label>
                  <label>Категория
                    <input data-meta="category" disabled={catalogLocked} list="cat-hints" value={current.category ?? ""} placeholder="например, Свитшоты" onChange={(e) => patchCurrent({ category: e.target.value })} style={{ width: "100%", boxSizing: "border-box", fontSize: 12 }} />
                    <datalist id="cat-hints">{CATEGORY_HINTS.map((x) => <option key={x} value={x} />)}</datalist>
                  </label>
                  {(() => {
                    const names = Array.from(new Map(optionGroups.flatMap((g) => g.inputs).map((i) => [i.name, i.title ?? i.name] as const)).entries());
                    if (names.length === 0) return null;
                    const sel = current.shownOptions ?? names.map(([n]) => n);
                    return (
                      <div data-panel="shown-options">
                        <div style={{ color: "#5a6b62" }}>Опции, которые видит пользователь на странице чертежа {current.shownOptions ? "" : "(сейчас: все)"}</div>
                        <div style={{ maxHeight: 180, overflowY: "auto" }}>
                          {names.map(([n, t]) => (
                            <label key={n} style={{ display: "block" }}>
                              <input type="checkbox" data-shown-option={n} checked={sel.includes(n)}
                                onChange={(e) => patchCurrent({ shownOptions: e.target.checked ? [...sel, n] : sel.filter((x) => x !== n) })} /> {t}
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  {modeOf(current) === "constructor" && (
                    <div data-panel="links-editor" style={{ borderTop: "1px solid #dfe8e2", paddingTop: 6 }}>
                      <button data-open-links onClick={() => setShowLinks(true)} style={{ fontSize: 12 }}>🔗 Схема связей элементов…</button>
                      <div style={{ color: "#5a6b62", marginTop: 3 }}>Какие элементы (манжета, карманы, пояс) подключаются при выборе опций — настраивается отдельно, пользователь этого не видит.</div>
                    </div>
                  )}
                  {modeOf(current) === "constructor" && (() => {
                    const opts = optionGroups.flatMap((g) => g.inputs.filter((x) => x.option).map((x) => ({ name: x.name, title: x.title ?? x.name, values: x.values })));
                    const parentName = "opt_5", childName = depChild;
                    const p = opts.find((o) => o.name === parentName), c = opts.find((o) => o.name === childName);
                    if (!p || !c) return null;
                    const asStr = (v: unknown) => String(Array.isArray(v) ? v[0] : v);
                    const pvals = Array.from(new Set((p.values ?? []).map(asStr)));
                    const cvals = depChild === "facing_t" ? Array.from(new Set(["1", "2", "3", "4", "5", "0", ...((c.values ?? []).map(asStr))])) : Array.from(new Set((c.values ?? []).map(asStr)));
                    const deps = current.deps ?? {};
                    const allowed = (pv: string): string[] => deps[parentName]?.[pv]?.[childName] ?? [];
                    const setAllowed = (pv: string, cv: string, on: boolean) => {
                      const cur = allowed(pv);
                      const nextVals = on ? Array.from(new Set([...cur, cv])) : cur.filter((x) => x !== cv);
                      const next = { ...deps, [parentName]: { ...(deps[parentName] ?? {}), [pv]: { ...((deps[parentName] ?? {})[pv] ?? {}), [childName]: nextVals } } };
                      patchCurrent({ deps: next });
                    };
                    const ALLOWED_P6: Record<string, string[]> = {
                      "101": ["101","102","103","118","322","323","324","325","326","327","328","408","409"],
                      "102": ["102","118","408","409"],
                      "103": ["101","102","103","118","322","323","324","325","326","327","328","408","409"],
                      "104": ["103","118","322","323","324","325","326","327","328","408","409"],
                      "105": ["118","322","323","324","325","326","327","328","408","409"],
                      "106": ["118","322","323","324","325","326","327","328","408"],
                      "107": ["118","322","323","324","325","326","327","328"],
                      "108": ["101","102","103","118","322","323","324","325","326","327","328","408","409"],
                      "222": ["101","102","103","118","323","324","325","326","327","328"],
                      "223": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "224": ["103","118","322","323","324","325","326","327","328"],
                      "225": ["118","322","323","324","325","326","327","328"],
                      "226": ["118","322","323","324","325","326","327","328"],
                      "227": ["118","322","323","324","325","326","327","328"],
                      "228": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "322": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "323": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "324": ["103","118","322","323","324","325","326","327","328"],
                      "325": ["118","322","323","324","325","326","327","328"],
                      "326": ["118","322","323","324","325","326","327","328"],
                      "327": ["118","322","323","324","325","326","327","328"],
                      "328": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "330": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "331": ["101","102","103","118","322","323","324","325","326","327","328"],
                      "401": ["118","323","324","325","326","327","328","401","402","403","408","409"],
                      "402": ["118","323","324","325","326","327","328","401","402","403","408","409"],
                      "403": ["118","323","324","325","326","327","328","401","402","403","408","409"],
                      "404": ["118","323","324","325","326","327","328","401","402","403","408","409"],
                      "502": ["322","323","324","325","326","327","328","502"],
                      "601": ["118","322","323","324","325","326","327","328","408"],
                    };
                    const def = (v: string): string[] | null => {
                      if (depChild === "opt_6") return ALLOWED_P6[v] ?? null;
                      const n = Number(v);
                      if (n === 101) return ["1", "2", "3", "4", "5"];
                      if (n >= 102 && n <= 106) return ["1", "2", "3", "4"];
                      if (n === 107 || n === 108) return ["1", "2", "3"];
                      if ((n >= 222 && n <= 226) || n === 228) return ["2", "3", "4"];
                      if (n === 227) return ["2", "3"];
                      if (n >= 322 && n <= 328) return ["2", "3"];
                      if (n >= 401 && n < 500) return ["2", "3"];
                      if (n === 502) return ["1", "2", "3"];
                      return null;
                    };
                    const fill = () => {
                      const pd = { ...(deps[parentName] ?? {}) };
                      for (const pv of pvals) { const d = def(pv); if (d) pd[pv] = { ...(pd[pv] ?? {}), [childName]: d }; }
                      const next: Record<string, unknown> = { ...deps, [parentName]: pd };
                      if (depChild === "opt_6") {
                        // стойка (facing_t = 5) сочетается только с opt_6 = 101
                        next.facing_t = { ...((deps as unknown as Record<string, unknown>).facing_t ?? {}), "5": { opt_6: ["101"] } };
                      }
                      patchCurrent({ deps: next as typeof deps });
                    };
                    return (
                      <details data-panel="option-deps" open style={{ borderTop: "1px solid #dfe8e2", paddingTop: 6 }}>
                        <summary style={{ cursor: "pointer", fontWeight: "bold" }}>🔗 Связи опций: {p.title} → {depChild === "opt_6" ? "Линия горловины спинки" : "Обработка горловины"}</summary>
                        <div style={{ display: "flex", gap: 6, margin: "4px 0" }}>
                          <button data-dep-child="facing_t" onClick={() => setDepChild("facing_t")} style={{ fontSize: 11, fontWeight: depChild === "facing_t" ? "bold" : "normal" }}>Обработка горловины</button>
                          <button data-dep-child="opt_6" onClick={() => setDepChild("opt_6")} style={{ fontSize: 11, fontWeight: depChild === "opt_6" ? "bold" : "normal" }}>Линия горловины спинки</button>
                        </div>
                        <div style={{ color: "#5a6b62", margin: "4px 0" }}>
                          {depChild === "opt_6" ? "Какие линии горловины спинки допустимы при выбранной линии переда (исключения par_6 уже учтены)." : "Какие обработки (1–5) допустимы для каждой горловины. 0 — не отмечать: на сайт не пойдёт."}
                        </div>
                        <button onClick={fill} style={{ fontSize: 11.5 }}>Заполнить по матрице</button>
                        <div style={{ maxHeight: 300, overflow: "auto", marginTop: 4 }}>
                          <table data-deps-table style={{ borderCollapse: "collapse", fontSize: 11 }}>
                            <thead><tr><th style={{ padding: "2px 6px", textAlign: "left" }}>{p.name}</th>{cvals.map((cv) => <th key={cv} style={{ padding: "2px 6px" }}>{cv}</th>)}</tr></thead>
                            <tbody>
                              {pvals.map((pv) => (
                                <tr key={pv}>
                                  <td style={{ padding: "2px 6px", fontWeight: "bold" }}>{pv}</td>
                                  {cvals.map((cv) => (
                                    <td key={cv} style={{ padding: "2px 6px", textAlign: "center" }}>
                                      <input type="checkbox" data-dep={pv + ":" + cv} checked={allowed(pv).includes(cv)} onChange={(e) => setAllowed(pv, cv, e.target.checked)} />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    );
                  })()}
                  {modeOf(current) === "constructor" && ELEMENT_ROLES.map((r) => {
                    const all = constructions.filter((c) => c.kind === r.kind);
                    if (all.length === 0) return null;
                    const sel = current.allowed?.[r.kind] ?? [];
                    return (
                      <div key={r.kind}>
                        <div style={{ color: "#5a6b62" }}>{r.title} — что можно выбрать на сайте {sel.length === 0 && "(сейчас: любой)"}</div>
                        <label style={{ display: "block" }}>
                          <input type="checkbox" data-allow-none={r.kind} disabled={catalogLocked} checked={!current.required?.[r.kind]}
                            onChange={(e) => patchCurrent({ required: { ...(current.required ?? {}), [r.kind]: !e.target.checked } })} /> — без этого элемента (разрешить на сайте)
                        </label>
                        {all.map((c) => (
                          <label key={c.id} style={{ display: "block" }}>
                            <input type="checkbox" data-allowed={r.kind + ":" + c.id} disabled={catalogLocked} checked={sel.includes(c.id)}
                              onChange={(e) => patchCurrent({ allowed: { ...(current.allowed ?? {}), [r.kind]: e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id) } })} /> {c.name}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
            {!codeBelow && renderEditor()}
          </>
        )}
      </div>
      <div data-resize="left" onMouseDown={(e) => dragWidth(e, leftW, 1, 280, 900, setLeftW)} onDoubleClick={() => setLeftW(420)} title="Тяните, чтобы изменить ширину (двойной клик — вернуть)"
        style={{ cursor: "col-resize", background: "#c7d6cd", borderLeft: "1px solid #b3c5ba", borderRight: "1px solid #b3c5ba", display: onlyDrawing ? "none" : undefined, gridRow: !onlyDrawing && codeBelow && codeShown ? "1" : undefined, gridColumn: !onlyDrawing && codeBelow && codeShown ? "2" : undefined }} />
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, height: !onlyDrawing && codeBelow && codeShown ? "100%" : "100vh", gridRow: !onlyDrawing && codeBelow && codeShown ? "1" : undefined, gridColumn: !onlyDrawing && codeBelow && codeShown ? "3" : undefined }}>
        {/* Панель над чертежом: три строки ФИКСИРОВАННОЙ высоты (инструменты, скачивание, подсказка), полос прокрутки нет —
            иначе при "взятии" детали панель меняла высоту и чертёж прыгал под курсором. */}
        <style>{`.sv-row{scrollbar-width:none;-ms-overflow-style:none}.sv-row::-webkit-scrollbar{display:none}`}</style>
        <div style={{ borderBottom: "1px solid #c7d6cd", background: "#fff", padding: "6px 12px 2px" }}>
          <div data-open-title style={{ fontSize: 13, marginBottom: 3, color: "#2d3a33" }}>
            Открыто: <b>{current.name}</b>{current.rb || current.repoFile ? <span style={{ color: "#5a6b62" }}> · файл {current.repoFile}{current.rb ? " (из VS Code)" : ""}</span> : null}
            {scriptResult.pieces.length > 0 && <span style={{ color: "#5a6b62" }}> · деталей: {scriptResult.pieces.length}</span>}
          </div>
          {(scriptResult.ошибка || chain.elements.some((e) => e.result.ошибка)) && (
            <div data-build-error style={{ margin: "2px 0 4px", padding: "4px 8px", background: "#fdecea", border: "1px solid #c0392b", borderRadius: 4, color: "#8a2a1f", fontSize: 12.5, maxHeight: 70, overflowY: "auto" }}>
              {scriptResult.ошибка && (() => {
                const w = errorWhere(current, scriptResult.ошибка.line);
                return <div>⚠ <b>Ошибка построения{current.repoFile ? ` (${current.repoFile})` : ""}:</b> {scriptResult.ошибка.message}
                  {w && <> — <b>{w.file}, строка {w.line}</b> <a href={w.url} style={{ color: "#8a2a1f", textDecoration: "underline" }}>открыть в VS Code</a></>}
                  {!w && scriptResult.ошибка.line && <> — строка скрипта {scriptResult.ошибка.line}</>}</div>;
              })()}
              {chain.elements.filter((e) => e.result.ошибка).map((e, i) => {
                const w = errorWhere(e.c, e.result.ошибка!.line);
                return <div key={i}>⚠ <b>Ошибка в элементе «{e.c.name}»:</b> {e.result.ошибка!.message}
                  {w && <> — <b>{w.file}, строка {w.line}</b> <a href={w.url} style={{ color: "#8a2a1f", textDecoration: "underline" }}>открыть в VS Code</a></>}</div>;
              })}
            </div>
          )}
          <div className="sv-row" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", minHeight: 30 }}>
            <button onClick={() => setZoom((z) => z / 1.25)} title="Уменьшить">🔍−</button>
            <button onClick={() => setZoom((z) => z * 1.25)} title="Увеличить">🔍+</button>
            <button data-labels onClick={() => setNamesOn((v) => !v)} style={{ fontWeight: namesOn ? "bold" : "normal", background: namesOn ? undefined : "#ffe9b0" }} title="Показывать названия точек и деталей на чертеже">Аа</button>
            <button data-zoom-points onClick={() => { if (zoomPick) setZoomPick(null); else { setZoomPick({ first: null }); showNotice("Кликните в любом месте чертежа — первый угол участка, затем противоположный угол. Esc — отмена."); } }} style={{ fontWeight: zoomPick ? "bold" : "normal", background: zoomPick ? "#ffe9b0" : undefined }} title="Увеличить участок: нажмите, кликните в любом месте чертежа (первый угол), затем в другом (противоположный угол) — участок станет почти во весь экран">🔍 ▭</button>
            <button data-zoom-fit onClick={() => fitToWindow()} title="Вписать весь чертёж со всеми деталями в окно">100%</button>
            <span style={{ fontSize: 11, color: "#5a6b62", minWidth: 34 }}>{Math.round(zoom * 100)}%</span>
            {showSidePanel && !onlyDrawing && <button data-hide-right onClick={() => { setHideRight((v) => !v); setTimeout(() => fitToWindow(), 80); }} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: hideRight ? "bold" : "normal" }} title={hideRight ? "Показать правую панель (элементы изделия и опции)" : "Спрятать правую панель (элементы изделия и опции) — больше места чертежу"}>{hideRight ? "◀ Опции" : "Опции ▶"}</button>}
            {hasPieces && <button data-ghost-save onClick={() => { setGhosts((g) => ({ ...g, [currentId]: { pieces: scriptResult.pieces, xf: { ...xfNow } } })); setGhostOn(true); showNotice("Чертёж запомнен как фон (серый). Меняйте построение — прежний вид останется под новым."); }} style={{ flex: "none", whiteSpace: "nowrap" }} title="Запомнить текущие лекала как фон: после правок видно, что изменилось">📌 В фон</button>}
            {ghost && <button data-ghost-toggle onClick={() => setGhostOn((v) => !v)} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: ghostOn ? "bold" : "normal" }} title="Показать / скрыть фоновые лекала">👁 Фон</button>}
            {ghost && <button data-ghost-clear onClick={() => setGhosts((g) => { const n = { ...g }; delete n[currentId]; return n; })} style={{ flex: "none", whiteSpace: "nowrap" }} title="Убрать фон">✕ фон</button>}
            <button data-ruler-toggle onClick={() => setRulerOn((v) => !v)} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: rulerOn ? "bold" : "normal", background: rulerOn ? "#ffe8d6" : undefined }} title="Линейка: кликните первую и вторую точку — длина и угол наклона (Esc — выключить)">📏 Линейка</button>
            {curKind === "base" && hasPieces && (() => {
              const saved = !!openModel && sameAsSaved(openModel);
              return <button data-save-model disabled={saved} onClick={() => saveModel()} style={{ flex: "none", whiteSpace: "nowrap" }} title={saved ? `В модели ${openModel!.code} уже записано то, что на экране. ${modelsWhere()}` : openModel ? `Записать текущий набор в открытую модель ${openModel.code}` : "Сохранить текущий набор (основа, элементы, опции, прибавки, мерки) как модель с кодом АЛГОРИТМ_00001"}>{saved ? `✓ ${openModel!.code} сохранена` : `💾 ${openModel ? `Сохранить ${openModel.code}` : "Сохранить модель"}`}</button>;
            })()}
            {curKind === "base" && hasPieces && openModel && <button data-save-model-new onClick={() => saveModel("", true)} style={{ flex: "none", whiteSpace: "nowrap" }} title="Сохранить как ещё одну модель с новым номером">＋ как новую</button>}
            <button data-vars-toggle onClick={() => setVarsOpen((v) => !v)} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: varsOpen ? "bold" : "normal" }} title="Значения переменных: всё, что считает построение; клик по строке откроет код с расчётом">📋 Переменные</button>
            {hasPieces && <button data-print-toggle onClick={() => setPrintOpen((v) => !v)} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: printOpen ? "bold" : "normal" }} title="Печать и скачивание: PDF, DXF, PLT, размеры рулона">🖨 Печать ▾</button>}
            <button data-only-drawing onClick={() => { setOnlyDrawing((v) => !v); setTimeout(() => fitToWindow(), 80); }} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: onlyDrawing ? "bold" : "normal" }} title={onlyDrawing ? "Вернуть левую колонку и правую полоску" : "Спрятать всё, кроме чертежа (удобно при работе в VS Code)"}>{onlyDrawing ? "▤ Показать панели" : "▣ Только чертёж"}</button>
            <button data-code-below onClick={() => { if (!codeBelow) { setCodeBelow(true); setCodeShown(true); } else setCodeShown((v) => !v); setTimeout(() => fitToWindow(), 80); }} style={{ flex: "none", whiteSpace: "nowrap", fontWeight: codeBelow && codeShown ? "bold" : "normal" }} title={!codeBelow ? "Открыть код под чертежом: длинные строки и результат рядом" : codeShown ? "Скрыть панель кода" : "Показать панель кода"}>{!codeBelow ? "⇲ Код снизу" : codeShown ? "⤓ Спрятать код" : "⤒ Показать код"}</button>
            {current.rb && (
              <select data-code-target value={codeTarget} onChange={(e) => setCodeTarget(e.target.value as "left" | "vscode")} style={{ flex: "none", fontSize: 12 }}
                title="Куда открывать код по клику на точку чертежа. Ctrl+клик — в другое место">
                <option value="left">клик по точке → код слева</option>
                <option value="vscode">клик по точке → VS Code</option>
              </select>
            )}
            {hasPieces && (
              <>
                <span style={{ width: 1, alignSelf: "stretch", background: "#c7d6cd", margin: "0 6px", flex: "none" }} />
                <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4, cursor: "pointer", whiteSpace: "nowrap", flex: "none" }} title="Припуски на швы. Снято — припусков нет совсем, в том числе тех, что строит сам скрипт (подгиб и т. п.)">
                  <input type="checkbox" data-toggle="allowance" checked={showAllowance} onChange={(e) => setShowAllowance(e.target.checked)} />
                  Припуски на швы
                </label>
                {scriptResult.pieces.length > 1 && (
                  <button
                    data-arrange onClick={() => setPieceXf((all) => ({ ...all, [currentId]: leko.arrangePieces(scriptResult.pieces, { allowance: allowanceOn, transforms: xfNow }) }))}
                    style={{ fontSize: 11.5, flex: "none" }} title="Разложить детали в ряд без наложений (так же они попадут в PDF и DXF, если накладываются)"
                  >⊞ разложить</button>
                )}
                <button
                  data-reset-pieces disabled={Object.keys(xfNow).length === 0}
                  onClick={() => { setGrab(null); setPieceXf((all) => ({ ...all, [currentId]: {} })); }} style={{ fontSize: 11.5, flex: "none" }}
                  title="Вернуть детали на исходные места (как в построении)"
                >↺ детали на место</button>
              </>
            )}
          </div>
          {hasPieces && printOpen && (
            <div ref={printPopRef} style={{ position: "relative", height: 0, zIndex: 40 }}>
            <div style={{ position: "absolute", left: 0, top: 2, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", maxWidth: "min(980px, 100%)", padding: "8px 10px", background: "#fff", border: "1px solid #b3c5ba", borderRadius: 4, boxShadow: "0 6px 18px rgba(0,0,0,.2)" }}>
              <span style={{ fontSize: 11.5, color: "#5a6b62", whiteSpace: "nowrap", flex: "none" }}>Скачать:</span>
              <label style={{ fontSize: 11.5, flex: "none", display: "flex", alignItems: "center", gap: 3 }} title="Печатать линию шва (контур детали без припуска) в PDF и PLT. Выключено — только внешний контур реза (линия по припуску), удобно, когда припуски на швы описаны в документации. Работает при включённом припуске">
                <input data-seam-line type="checkbox" checked={seamLine} onChange={(e) => changeSeamLine(e.target.checked)} />линия шва
              </label>
              <label style={{ fontSize: 11.5, flex: "none", display: "flex", alignItems: "center", gap: 3 }} title="Чёрно-белая печать PDF: все детали одним чёрным цветом, для принтеров и плоттеров без цвета. Выключено — детали разных цветов, как на экране">
                <input data-mono type="checkbox" checked={mono} onChange={(e) => changeMono(e.target.checked)} />ч/б
              </label>
              <label style={{ fontSize: 11.5, flex: "none", display: "flex", alignItems: "center", gap: 3 }} title="Для раскладки и раскроя: на лекалах только номер детали, размер и долевая — без названия, количества, других надписей и меток-чёрточек на швах; галочки на припуске и внутренние линии, например намелка кармана, остаются (PDF, DXF, PLT). Номер тот же, что в спецификации">
                <input data-number-only type="checkbox" checked={numberOnly} onChange={(e) => changeNumberOnly(e.target.checked)} />только № и долевая
              </label>
              <button data-download="pdf" onClick={() => void downloadFile("pdf")} style={{ fontSize: 11.5, flex: "none" }} title="PDF в натуральную величину на одном листе (для плоттера или печати на заказ)">⬇ PDF 1:1</button>
              <button data-download="pdfA4" onClick={() => void downloadFile("pdfA4")} style={{ fontSize: 11.5, flex: "none" }} title="PDF по листам A4 с метками склейки — печатается на домашнем принтере, масштаб 100%">⬇ PDF A4</button>
              <button data-download="pdfA3" onClick={() => void downloadFile("pdfA3")} style={{ fontSize: 11.5, flex: "none" }} title="PDF по листам A3 с метками склейки — для печати в копицентре или на принтере A3, масштаб 100%">⬇ PDF A3</button>
              <button data-download="pdfA0" onClick={() => void downloadFile("pdfA0")} style={{ fontSize: 11.5, flex: "none" }} title="PDF на листах A0 (84×119 см) для широкоформатного плоттера, масштаб 100%">⬇ PDF A0</button>
              <button data-download="dxf" onClick={() => void downloadFile("dxf")} style={{ fontSize: 11.5, flex: "none" }} title="DXF AAMA в сантиметрах (читают CLO3D, Modaris и другие САПР) вместе с файлом градации .rul того же имени. Припуски — по галочке «Припуски на швы»">⬇ DXF AAMA</button>
              <button data-download="pdfRoll" onClick={() => void downloadFile("pdfRoll")} style={{ fontSize: 11.5, flex: "none" }} title="PDF для рулонного плоттера: ширина страницы = ширина печати, длина — по чертежу или заданная, детали уложены рядами в ширину печати (поля под ролики остаются пустыми), масштаб 100%">⬇ PDF рулон</button>
              <input data-roll-print type="text" inputMode="decimal" value={rollPrint} onChange={(e) => changeRoll("print", e.target.value)} placeholder="ширина, см"
                style={{ width: 78, fontSize: 11.5, flex: "none" }} title="Ширина печати плоттера, см (например 91,1; у перьевого — ширина печати, а не бумаги). Пусто — 91,1. Внутри оставляется запас по 5 мм" />
              {resetBtn(rollPrint, () => changeRoll("print", ""))}
              <input data-roll-len type="text" inputMode="decimal" value={rollLen} onChange={(e) => changeRoll("len", e.target.value)} placeholder="длина, см"
                style={{ width: 78, fontSize: 11.5, flex: "none" }} title="Наибольшая длина листа в рулоне, см (например 300). Пусто — длина по чертежу. Чертёж длиннее режется на страницы этой длины, пустой хвост отрезается" />
              {resetBtn(rollLen, () => changeRoll("len", ""))}
              <button data-download="spec" onClick={() => void downloadSpec()} style={{ fontSize: 11.5, flex: "none", fontWeight: "bold" }} title="Спецификация деталей (PDF A4): список лекал по материалам и количество деталей кроя">⬇ Спецификация</button>
              <button data-download="plt" onClick={() => void downloadFile("plt")} style={{ fontSize: 11.5, flex: "none" }} title="PLT (HPGL) для перьевого плоттера: натуральная величина, контур, припуск пунктиром, внутренние линии, надсечки, долевая, подписи деталей">⬇ PLT</button>
              <input data-plt-width type="text" inputMode="decimal" value={pltWidth} onChange={(e) => changePltWidth(e.target.value)} placeholder="ширина, см"
                style={{ width: 78, fontSize: 11.5, flex: "none" }} title="Ширина рулона вашего плоттера в сантиметрах (например 90 или 120). Детали будут уложены колонками в эту ширину, при необходимости повёрнуты на 90°. Пусто — как расставлены на экране" />
              {resetBtn(pltWidth, () => changePltWidth(""))}
              <input data-plt-len type="text" inputMode="decimal" value={pltLen} onChange={(e) => changePltLen(e.target.value)} placeholder="длина, см"
                style={{ width: 78, fontSize: 11.5, flex: "none" }} title="Длина листа PLT, см (например 300). Пусто — длина по чертежу. Работает вместе с шириной; чертёж длиннее режется на листы этой длины" />
              {resetBtn(pltLen, () => changePltLen(""))}
            </div>
            </div>
          )}
          {hasPieces && (
            <div style={{ height: 20, lineHeight: "20px", fontSize: 11.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: grab ? "#8a2a1f" : "#5a6b62" }}>
              {grab
                ? <>Деталь «{grab.key}» взята: двигайте мышью, <b>←/→</b> — повернуть (Shift — 10°, Alt — 0.1°), клик — положить, <b>Esc</b> — отмена</>
                : notice ? <span data-notice title={notice} style={{ color: "#8a5a2a" }}>{notice}</span>
                : rulerOn ? <span style={{ color: "#c2410c" }}>📏 Линейка: {!ruler ? "кликните первую точку" : !ruler.b ? "кликните вторую точку" : "готово — клик начнёт новое измерение"} (точки притягиваются; Esc — выключить)</span>
                : "Детали: клик по крупной точке в центре — взять и двигать"}
            </div>
          )}
        </div>
        {showLinks && (() => {
          const root = (current.kind ?? "base") === "base" ? current : findBaseFor(constructions, current);
          return root ? <LinksScreen constructions={constructions} root={root} optionsOf={linkOptionsOf}
            onPatch={(id, patch) => setConstructions((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)))}
            onUpload={uploadLinkedElement} onClose={() => setShowLinks(false)} /> : null;
        })()}
        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <div
          ref={canvasRef}
          onClick={handleCanvasClick} onMouseMove={handleCanvasMove} onMouseLeave={() => setTip(null)}
          style={{ padding: 16, overflow: "auto", background: "#eef3f0", flex: 1, minWidth: 0, minHeight: 0, cursor: grab ? "grabbing" : zoomPick || rulerOn ? "crosshair" : undefined }}
          dangerouslySetInnerHTML={{ __html: showGrading ? gradingSvg : scriptSvg }}
        />
        {tip && !rulerOn && <div style={{ position: "fixed", left: tip.x + 14, top: tip.y + 16, zIndex: 70, pointerEvents: "none", background: "rgba(30,45,38,.92)", color: "#fff", fontSize: 12, padding: "3px 7px", borderRadius: 4, whiteSpace: "pre" }}>{tip.text}</div>}
        {varsOpen && (
          <VarsPopup vars={scriptResult.переменные as Record<string, unknown>} lines={scriptResult.строки} rubyOf={rubyOfVar}
            onSetRange={setEaseRange}
            onPick={(name) => { ctrlRef.current = false; setVarsOpen(false); jumpToVar(name); }} onClose={() => setVarsOpen(false)} />
        )}
        {zoomPick && (() => {
          const sr = canvasRef.current?.querySelector("svg")?.getBoundingClientRect();
          const f = zoomPick.first;
          if (!sr || !f) return null;
          const x1 = sr.left + f.fx * sr.width, y1 = sr.top + f.fy * sr.height;
          const m = zoomMouse ?? { x: x1, y: y1 };
          return (
            <div style={{ position: "fixed", left: 0, top: 0, width: 0, height: 0, zIndex: 50, pointerEvents: "none" }}>
              <div style={{ position: "fixed", left: Math.min(x1, m.x), top: Math.min(y1, m.y), width: Math.abs(m.x - x1), height: Math.abs(m.y - y1), border: "2px dashed #d98a00", background: "rgba(255,200,80,0.15)" }} />
              <div style={{ position: "fixed", left: x1 - 6, top: y1 - 6, width: 12, height: 12, borderRadius: 6, background: "#d98a00", border: "2px solid #fff" }} />
            </div>
          );
        })()}
        {showSidePanel && !onlyDrawing && hideRight && (
          <button data-show-right onClick={() => { setHideRight(false); setTimeout(() => fitToWindow(), 80); }} title="Показать панель элементов изделия и опций"
            style={{ flexShrink: 0, width: 22, border: 0, borderLeft: "1px solid #b3c5ba", background: "#dfe8e2", color: "#2f6f4f", cursor: "pointer", writingMode: "vertical-rl", fontSize: 12, padding: "8px 0" }}>◀ Опции и элементы изделия</button>
        )}
        {showSidePanel && !onlyDrawing && !hideRight && (
          <>
          <div data-resize="right" onMouseDown={(e) => dragWidth(e, rightW, -1, 160, 700, setRightW)} onDoubleClick={() => setRightW(210)} title="Тяните, чтобы изменить ширину (двойной клик — вернуть)"
            style={{ width: 6, flexShrink: 0, cursor: "col-resize", background: "#c7d6cd" }} />
          <div data-panel="options" style={{ width: rightW, flexShrink: 0, overflowY: "auto", background: "#fff", padding: "8px 8px 24px" }}>
            <button data-hide-right-inner onClick={() => { setHideRight(true); setTimeout(() => fitToWindow(), 80); }} title="Спрятать эту панель — больше места чертежу" style={{ float: "right", fontSize: 11, padding: "1px 6px", marginBottom: 4 }}>скрыть ▶</button>
            {curKind === "base" && modeOf(current) === "constructor" && !userView && (
              <div data-panel="elements" style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 12, fontWeight: "bold", marginBottom: 4 }}>Элементы изделия</div>
                {curKind === "base" ? ELEMENT_ROLES.filter((r) => r.kind !== "cuff").map((r) => {
                  const cands = elementCandidates(r.kind);
                  if (cands.length === 0 && !current.attached?.[r.kind]) return null;
                  return (
                    <label key={r.kind} style={{ display: "block", fontSize: 10.5, color: "#5a6b62", marginBottom: 4 }}>
                      {r.slot}
                      <select data-slot={r.kind} value={current.attached?.[r.kind] ?? ""} onChange={(e) => setSlot(r.kind, e.target.value)}
                        style={{ width: "100%", fontSize: 12, padding: "3px 4px", marginTop: 1 }}>
                        <option value="">{r.kind === "cuff" ? "— автоматически (по низу рукава) —" : "— без элемента —"}</option>
                        {cands.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        {current.attached?.[r.kind] && !cands.some((c) => c.id === current.attached?.[r.kind]) && (() => { const c = constructions.find((x) => x.id === current.attached?.[r.kind]); return c ? <option value={c.id}>{c.name}</option> : null; })()}
                      </select>
                    </label>
                  );
                }) : (
                  <div style={{ fontSize: 11.5, color: "#5a6b62" }}>Получает значения от основы «{chain.from?.name}».</div>
                )}
                {curKind === "base" && (
                  <label data-nolinks style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 11.5, marginBottom: 4, cursor: "pointer" }} title="Пояс, манжета, карманы и т. п. подключаются сами, когда выбрано нужное значение опции (схема связей). Снимите, чтобы были только элементы, выбранные вами.">
                    <input type="checkbox" checked={!current.noLinks} onChange={(e) => patchCurrent({ noLinks: !e.target.checked })} />
                    подключать элементы по опциям автоматически
                  </label>
                )}
                {curKind === "base" && (current.extra ?? []).length > 0 && (
                  <div data-extra-list style={{ fontSize: 11.5, marginBottom: 4 }}>
                    <span style={{ color: "#5a6b62" }}>Подключено вручную: </span>
                    {(current.extra ?? []).map((id) => { const c = constructions.find((x) => x.id === id); return c ? (
                      <span key={id} style={{ display: "inline-block", border: "1px solid #b9cdbf", borderRadius: 4, padding: "0 4px", margin: "0 4px 3px 0", background: "#f1f8f3" }}>
                        {codeOf(c)} <button onClick={() => toggleElement(id)} title="Отключить" style={{ fontSize: 10, padding: "0 3px", border: "none", background: "none", cursor: "pointer" }}>✕</button>
                      </span>
                    ) : null; })}
                  </div>
                )}
                {curKind === "base" && chain.elements.some((e) => !Object.values(current.attached ?? {}).includes(e.c.id) && !(current.extra ?? []).includes(e.c.id)) && (
                  <div data-auto-list style={{ fontSize: 11.5, marginBottom: 4 }}>
                    <span style={{ color: "#5a6b62" }}>Подключились сами (по опциям): </span>
                    {chain.elements.filter((e) => !Object.values(current.attached ?? {}).includes(e.c.id) && !(current.extra ?? []).includes(e.c.id)).map((e) => (
                      <span key={e.c.id} style={{ display: "inline-block", border: "1px solid #d9c9a3", borderRadius: 4, padding: "0 4px", margin: "0 4px 3px 0", background: "#fbf6ea" }}>
                        {codeOf(e.c)} <button onClick={() => toggleElement(e.c.id)} title="Не подключать" style={{ fontSize: 10, padding: "0 3px", border: "none", background: "none", cursor: "pointer" }}>✕</button>
                      </span>
                    ))}
                  </div>
                )}
                {curKind === "base" && (current.blocked ?? []).length > 0 && (
                  <div style={{ fontSize: 11, color: "#8a6d1f", marginBottom: 4 }}>
                    Отключено: {(current.blocked ?? []).map((id) => constructions.find((x) => x.id === id)).filter((c): c is SavedConstruction => !!c).map((c) => (
                      <span key={c.id} style={{ marginRight: 6 }}>{codeOf(c)} <button onClick={() => patchCurrent({ blocked: (current.blocked ?? []).filter((x) => x !== c.id) })} title="Снова подключать по опции" style={{ fontSize: 10, padding: "0 3px" }}>вернуть</button></span>
                    ))}
                  </div>
                )}
                {curKind === "base" && (
                  <details data-any-element style={{ fontSize: 11.5, marginBottom: 6 }}>
                    <summary style={{ cursor: "pointer", color: "#2f6f4f" }}>＋ Подключить любой элемент</summary>
                    <input value={elemFilter} onChange={(e) => setElemFilter(e.target.value)} placeholder="поиск по коду или названию" style={{ width: "100%", boxSizing: "border-box", fontSize: 11.5, margin: "3px 0" }} />
                    <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid #dfe8e2", borderRadius: 4, padding: 3 }}>
                      {constructions.filter((c) => c.id !== current.id && (codeOf(c) + " " + c.name).toLowerCase().includes(elemFilter.trim().toLowerCase()))
                        .sort((a, b) => codeOf(a).localeCompare(codeOf(b)))
                        .map((c) => {
                          const manual = Object.values(current.attached ?? {}).includes(c.id) || (current.extra ?? []).includes(c.id);
                          const auto = !manual && chain.elements.some((e) => e.c.id === c.id);
                          const on = manual || auto;
                          return (
                            <label key={c.id} style={{ display: "flex", gap: 4, alignItems: "baseline", cursor: "pointer", padding: "1px 0" }}>
                              <input type="checkbox" data-any-el={codeOf(c)} checked={on} onChange={() => toggleElement(c.id)} />
                              <span><b>{codeOf(c)}</b> <span style={{ color: "#5a6b62" }}>{KIND_TITLES[c.kind ?? guessKind(codeOf(c))]}{c.name !== codeOf(c) ? " · " + c.name : ""}{auto ? " · подключён сам по опции" : ""}{(current.blocked ?? []).includes(c.id) ? " · отключён" : ""}</span></span>
                            </label>
                          );
                        })}
                    </div>
                    <div style={{ color: "#5a6b62", marginTop: 2 }}>Рукав и воротник встают на своё место (заменяют выбранный), остальное подключается всегда, без условий по опциям. Каталог править не нужно.</div>
                  </details>
                )}
                {curKind === "base" && !constructions.some((c) => (c.kind ?? "base") !== "base") && (
                  <div style={{ fontSize: 11, color: "#5a6b62" }}>Импортируйте рукав (.ALG): он подключится сюда.</div>
                )}
                {(chain.elements.some((e) => e.result.ошибка)) && (
                <details data-panel="links" style={{ marginTop: 4, fontSize: 11 }} open>
                  <summary style={{ cursor: "pointer", fontWeight: "bold" }}>Ошибка в элементе изделия</summary>
                  {curKind === "base" ? (
                    <>
                      <div style={{ color: "#5a6b62", margin: "3px 0" }}>Основа отдаёт: {Object.keys(chain.own.exports).length} значений (export_…)</div>
                      {chain.elements.map((e) => {
                        const miss = e.result.imports.filter((i) => !i.found);
                        return (
                          <div key={e.c.id} style={{ marginBottom: 4 }}>
                            <b>{e.role}</b> «{e.c.name}»: запросил {e.result.imports.length}, получил {e.result.imports.length - miss.length}
                            {miss.length > 0 && <div style={{ color: "#9a3a1f" }}>нет у основы: {miss.map((m) => m.name).join(", ")}</div>}
                            {e.result.ошибка && <div style={{ color: "#9a3a1f" }}>ошибка: {e.result.ошибка.message}</div>}
                          </div>
                        );
                      })}
                    </>
                  ) : (
                    <>
                      {(() => { const miss = chain.own.imports.filter((i) => !i.found); return (
                        <div>запросил {chain.own.imports.length}, получил {chain.own.imports.length - miss.length}
                          {miss.length > 0 && <div style={{ color: "#9a3a1f" }}>нет у основы: {miss.map((m) => m.name).join(", ")}</div>}</div>
                      ); })()}
                    </>
                  )}
                  <div style={{ color: "#5a6b62", marginTop: 3, maxHeight: 140, overflowY: "auto" }}>
                    {Object.entries(chain.exports).map(([k, v]) => <div key={k} title={k}>{k.replace(/^export_/, "")} = {typeof v === "number" ? Math.round(v * 100) / 100 : v}</div>)}
                  </div>
                </details>
                )}
              </div>
            )}
            {shownGroups.some((g) => g.inputs.length) && <div style={{ fontSize: 12, fontWeight: "bold", marginBottom: 2 }}>Опции</div>}
            {shownGroups.some((g) => g.inputs.length) && <div style={{ fontSize: 10.5, color: "#5a6b62", marginBottom: 6 }}>Раскройте опцию — внутри галочка «показывать покупателю». Не отмечено ничего — на сайте видны все.</div>}
            {OPTION_BLOCKS.flatMap((blk) => {
              const items = shownGroups.flatMap((g) => g.inputs.map((o) => ({ o, gid: g.id })))
                .filter((x) => blockOf(x.o.name, x.o.title) === blk)
                .sort((a, b) => optionRank(a.o.name) - optionRank(b.o.name));
              return items.length ? [
              <div key={"blk" + blk} style={{ fontSize: 11.5, fontWeight: "bold", color: "#2f6f4f", margin: "10px 0 4px", paddingBottom: 2, borderBottom: "1px solid #cfe0d6" }}>{blk}</div>,
              ...items.map(({ o, gid }) => { const okey = gid + ":" + o.name; return { o, okey, gid }; }).map(({ o, okey, gid }) => {
              const label = (v: number | [number, string]) => (typeof v === "number" ? String(v) : `${v[0]} — ${v[1]}`);
              const cur = o.values?.find((v) => (typeof v === "number" ? v : v[0]) === o.value);
              const curText = (cur !== undefined ? (typeof cur === "number" ? String(cur) : cur[1]) : String(o.value)).replace(/,\s*шаг\s*\d+/i, "");
              const open = openOpt === okey;
              return (
                <div key={okey} style={{ marginBottom: 4, border: "1px solid #d5e0d9", borderRadius: 5, background: open ? "#f1f7f3" : "#fafcfb" }}>
                  <button data-opt={o.name} onClick={() => setOpenOpt(open ? null : okey)}
                    style={{ width: "100%", textAlign: "left", background: "transparent", border: "none", padding: "5px 7px", cursor: "pointer", fontSize: 12 }}>
                    <div style={{ color: "#5a6b62", fontSize: 10.5 }}>{o.name === "fabric" ? "Материал" + (materialParts.length ? " (" + materialParts.join(", ") + ")" : "") : (o.title ?? o.name)}{o.hidden && <span title="Служебная опция: выбирает конструктор, пользователь на сайте её не видит" style={{ marginLeft: 6, color: "#8a6d1f" }}>🔒 не видна клиенту</span>}</div>
                    <div style={{ fontWeight: "bold" }}>{curText}</div>
                  </button>
                  {open && (
                    <div style={{ padding: "0 7px 6px" }}>
                      {(current.kind ?? "base") === "base" && (() => {
                        // Галочка «показывать покупателю» — та же пометка, что блок «В каталоге»: пишется в shownOptions основы.
                        // Не отмечена ни одна — на сайте видны все опции; отмечены — только они.
                        const all = optionGroups.flatMap((g) => g.inputs.map((x) => x.name));
                        const cur = current.shownOptions ?? all;
                        const on = cur.includes(o.name);
                        return (
                          <label data-shown-option={o.name} title="Видна ли эта опция покупателю на сайте. Не отмечено ничего — видны все."
                            style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11.5, margin: "2px 0 6px", color: on ? "#2f6f4f" : "#8a6d1f" }}>
                            <input type="checkbox" checked={on}
                              onChange={(e) => patchCurrent({ shownOptions: e.target.checked ? [...cur, o.name] : cur.filter((x) => x !== o.name) })} />
                            показывать покупателю{!on && <span style={{ color: "#8a9a92" }}> (сейчас скрыта)</span>}
                          </label>
                        );
                      })()}
                      <div style={{ margin: "2px 0 6px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button data-shown-reset onClick={() => resetShownValues(gid, o.name)}
                          title="Вернуть галочки к умолчанию: у горловин — только 101, у остальных опций — все значения"
                          style={{ fontSize: 10.5, color: "#5a6b62", background: "#fff", border: "1px solid #d5e0d9", borderRadius: 4, padding: "1px 8px", cursor: "pointer" }}>
                          ↺ Сбросить галочки
                        </button>
                        <button data-show-all onClick={() => setShowAllOpts((p) => ({ ...p, [okey]: !p[okey] }))}
                          title="Показать/скрыть значения, которых нет в текущем построении (полный набор из .rb). По умолчанию — только отмеченные «покупателю»."
                          style={{ fontSize: 10.5, color: "#5a6b62", background: "#fff", border: "1px solid #d5e0d9", borderRadius: 4, padding: "1px 8px", cursor: "pointer" }}>
                          {showAllOpts[okey] ? "Только отмеченные" : "Показать все значения"}
                        </button>
                      </div>
                      {o.hidden && <div style={{ fontSize: 10.5, color: "#8a6d1f", marginBottom: 4 }}>🔒 служебная опция модели — покупателю не показывается в любом случае</div>}
                      {o.values && (o.name === "opt_5" || o.name === "opt_6" || o.name === "opt_31") ? (
                        <NeckThumbs which={o.name === "opt_5" ? "front" : o.name === "opt_6" ? "back" : "hem"} current={o.value}
                          vals={(() => {
                            const allVals = (o.values ?? []).map((v) => (typeof v === "number" ? v : v[0]));
                            const sv = constructions.find((c) => c.id === gid)?.shownValues?.[o.name];
                            let shown = sv && sv.length && sv.length < allVals.length ? sv : (o.name === "opt_5" || o.name === "opt_6") ? [101] : allVals;
                            // Для задней горловины показываем значения, разрешённые связями (но галочки «покупателю» — вручную)
                            if (o.name === "opt_6" && current.deps?.opt_5?.__proto__ !== undefined) {
                              const p5 = chain.own.inputs.find((i) => i.name === "opt_5" && i.option);
                              const allowed = (current.deps as Record<string, Record<string, Record<string, string[]>>>).opt_5?.[String(p5?.value)]?.opt_6;
                              if (allowed && allowed.length) shown = allowed.map(Number).sort((a, b) => a - b);
                            }
                            const visible = showAllOpts[okey] ? allVals : shown;
                            return Array.from(new Set([...visible, o.value])).sort((a, b) => a - b);
                          })()}
                          labelOf={(n) => { const f = o.values?.find((v) => (typeof v === "number" ? v : v[0]) === n); return f === undefined || typeof f === "number" ? String(n) : f[1]; }}
                          depKey={JSON.stringify([effVals, current, runSettings, M, P])}
                          piecesFor={(n) => {
                            // для картинки нужен только контур: припуски не считаем (в разы быстрее), а опцию самого изделия считаем без рукавов и других элементов
                            const zero = Object.fromEntries(chain.own.allowances.map((a) => [a.name, 0]));
                            const st = { ...runSettings, allowanceValues: zero };
                            if (gid === currentId && curKind === "base") { const r0 = leko.runLekoScript(current.script, M, P, { ...(effVals[gid] ?? {}), [o.name]: n, seam_allowance: 0 }, undefined, st); if (r0.ошибка) throw new Error(r0.ошибка.message + (r0.ошибка.line ? " (строка скрипта " + r0.ошибка.line + ")" : "")); return r0.pieces as never; }
                            const v2: typeof effVals = {};
                            for (const k of Object.keys(effVals)) v2[k] = { ...effVals[k], seam_allowance: 0 };
                            v2[gid] = { ...(v2[gid] ?? {}), [o.name]: n };
                            const ch2 = runChain(constructions, current, M, P, v2, st); const er = ch2.own.ошибка ?? ch2.elements.find((e) => e.result.ошибка)?.result.ошибка; if (er) throw new Error(er.message); return ch2.pieces as never;
                          }}
                          onPick={(n) => { setInputValue(o.name, n, gid); setOpenOpt(null); }}
                          checked={(n) => { const sv = constructions.find((c) => c.id === gid)?.shownValues?.[o.name]; if (sv && sv.length) return sv.includes(n); return (o.name === "opt_5" || o.name === "opt_6") ? n === 101 : true; }}
                          onToggle={(n) => toggleShownValue(gid, o.name, n, o.values ? o.values.map((v) => (typeof v === "number" ? v : v[0])) : [])} />
                      ) : o.values ? o.values.map((v) => {
                        const val = typeof v === "number" ? v : v[0];
                        const sv = constructions.find((c) => c.id === gid)?.shownValues?.[o.name];
                        const allLen = o.values ? o.values.length : 0;
                        const eff = sv && sv.length && sv.length < allLen ? sv : null;
                        const on = eff ? eff.includes(val) : (o.name === "opt_5" || o.name === "opt_6") ? val === 101 : true;
                        return (
                          <div key={val} style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                            <button data-opt-value={val} onClick={() => { setInputValue(o.name, val, gid); setOpenOpt(null); }}
                              style={{ flex: 1, textAlign: "left", fontSize: 12, padding: "3px 6px", cursor: "pointer", borderRadius: 4, border: "1px solid " + (val === o.value ? "#2f6f4f" : "#d5e0d9"), background: val === o.value ? "#dff0e5" : "#fff" }}>
                              {label(v)}
                            </button>
                            <label title="Показывать этот вариант покупателю на сайте" style={{ fontSize: 9.5, color: "#5a6b62", display: "flex", alignItems: "center", gap: 3, cursor: "pointer", whiteSpace: "nowrap" }}>
                              <input type="checkbox" data-opt-check={val} checked={on}
                                onChange={() => toggleShownValue(gid, o.name, val, o.values!.map((x) => (typeof x === "number" ? x : x[0])))} />покупателю
                            </label>
                          </div>
                        );
                      }) : (
                        <>
                          <input type="number" step="any" value={o.value} style={{ width: "100%", boxSizing: "border-box" }}
                            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setInputValue(o.name, v, gid); }} />
                          {o.hint && <div style={{ fontSize: 10.5, color: "#5a6b62", marginTop: 3 }}>{o.hint}</div>}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            }) ] : [];
            })}
            <button disabled={!Object.keys(inputVals).some((k) => Object.keys(inputVals[k] ?? {}).length > 0)} style={{ fontSize: 11, marginTop: 6 }} onClick={() => setInputVals((prev) => { const n = { ...prev }; for (const g of optionGroups) delete n[g.id]; for (const e of chain.elements) delete n[e.c.id]; if (chain.base) delete n[chain.base.id]; if (chain.from) delete n[chain.from.id]; delete n[currentId]; return n; })}>↺ значения по умолчанию</button>
          </div>
          </>
        )}
        </div>
        {pickMenu && (
          <div
            ref={pickMenuRef}
            style={{
              position: "fixed", zIndex: 1000, minWidth: 200, maxHeight: "60vh", overflowY: "auto",
              left: Math.min(pickMenu.x + 6, window.innerWidth - 240),
              top: Math.min(pickMenu.y + 6, window.innerHeight - (pickMenu.names.length * 30 + 50)),
              background: "#fff", border: "1px solid #2f6f4f", borderRadius: 6, padding: 4,
              boxShadow: "0 4px 14px rgba(0,0,0,.25)",
            }}
          >
            <div style={{ fontSize: 10.5, color: "#5a6b62", padding: "2px 8px 4px" }}>Здесь несколько элементов — выберите:</div>
            {pickMenu.names.map((n, i) => {
              const v = scriptResult.переменные[n]
                ?? (scriptResult.pieces.some((pc) => pc.name.replace(/[^\wА-Яа-яЁё]/g, "_") === n) ? { kind: "piece" } : undefined);
              const prev = i > 0 ? scriptResult.переменные[pickMenu.names[i - 1]] : undefined;
              const firstNonPoint = i > 0 && kindOfVar(v) !== "точка" && kindOfVar(prev) === "точка";
              return (
                <div key={n}>
                {firstNonPoint && <div style={{ fontSize: 10.5, color: "#5a6b62", padding: "6px 8px 2px", borderTop: "1px solid #dfe8e2", marginTop: 3 }}>Линии и детали рядом:</div>}
                <button
                  onMouseEnter={() => setHighlightedVar(n)}
                  onClick={(ev) => {
                    setPickMenu(null); if (ev.ctrlKey || ev.metaKey) ctrlRef.current = !ctrlRef.current; jumpToVar(n);
                    // выбрана деталь — сразу берём её (прилипает к курсору), как по клику на крупную точку
                    const pcs = scriptResult.pieces;
                    const vv = scriptResult.переменные[n];
                    let idx = pcs.findIndex((pc) => pc === vv);
                    if (idx < 0) idx = pcs.findIndex((pc) => pc.name.replace(/[^\wА-Яа-яЁё]/g, "_") === n);
                    const key = idx >= 0 ? pieceKeyList[idx] : undefined;
                    if (key) setGrab({ key, mx: ev.clientX, my: ev.clientY, start: xfNow[key] ?? ZERO_XF });
                  }}
                  style={{
                    display: "flex", justifyContent: "space-between", alignItems: "baseline", width: "100%", gap: 14,
                    padding: "4px 8px", border: "none", textAlign: "left", cursor: "pointer",
                    fontFamily: "monospace", fontSize: 12.5,
                    background: highlightedVar === n ? "#fff3c4" : "transparent",
                  }}
                >
                  <b>{n}</b>
                  <span style={{ color: "#5a6b62", fontFamily: "sans-serif", fontSize: 11 }}>{kindOfVar(v)}</span>
                </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {!onlyDrawing && codeBelow && codeShown && (
        <div data-code-panel style={{ gridRow: "2", gridColumn: "1 / -1", borderTop: "1px solid #c7d6cd", background: "#fff", minHeight: 0, display: "flex", flexDirection: "column" }}>
          <div data-resize="code" title="Тяните, чтобы изменить высоту панели кода (двойной клик — сбросить)" onDoubleClick={() => setCodeH(380)}
            onMouseDown={(e) => {
              e.preventDefault();
              const startY = e.clientY, startH = codeH;
              const move = (ev: MouseEvent) => { const h = Math.min(Math.max(startH - (ev.clientY - startY), 140), Math.max(200, window.innerHeight - 220)); setCodeH(h); };
              const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); setTimeout(() => fitToWindow(), 60); };
              document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
            }}
            style={{ height: 6, cursor: "row-resize", background: "#c7d6cd", borderBottom: "1px solid #b3c5ba", flexShrink: 0 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 10px", borderBottom: "1px solid #e3ede7" }}>
            <b style={{ fontSize: 12 }}>Код</b>
            <span style={{ fontSize: 11, color: "#5a6b62" }}>{current.repoFile ?? current.name}</span>
            <button data-hide-code onClick={() => { setCodeShown(false); setTimeout(() => fitToWindow(), 80); }} style={{ marginLeft: "auto", fontSize: 11 }}>Скрыть ▶</button>
          </div>
          <div style={{ flex: 1, overflow: "auto", padding: "4px 10px 10px" }}>{renderEditor()}</div>
        </div>
      )}
    </div>
  );
}






























