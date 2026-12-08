/**
 * Конфигуратор лекал: форма (типовой размер или свои мерки, прибавки, опции, элементы) + образец чертежа с водяным знаком.
 * Чертёж считает сервер (/sk-api/…): построения в браузер не попадают, пришла только картинка и описание полей.
 */
(function (drupalSettings) {
  'use strict';
  var cfg = drupalSettings && drupalSettings.stroykroyShop;
  var root = document.getElementById('sk-configurator');
  if (!cfg || !root) return;

  // «Мой размер» покупателя: запоминается в браузере и подставляется при открытии лекала
  function defaultFigure() { try { return localStorage.getItem('skDefaultFigure') || ''; } catch (e) { return ''; } }
  var sel = { figure: defaultFigure() || undefined, height: null, bust: null, measurements: null, eases: {}, easeValues: {}, allowanceValues: {}, allowance: true, options: {}, elements: {}, seam: 1 };
  var form = null;          // последний ответ сервера (поля формы)
  var startFigure;          // размер, с которым покупатель пришёл: к нему возвращает кнопка «Вернуть типовой размер»
  var timer = null, ctrl = null, seq = 0;
  var els = {};             // ссылки на узлы
  var optionsSig = '';
  var easeSig = '';

  function h(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function fmt(v) { return String(Math.round(v * 100) / 100).replace('.', ','); }
  function parse(t) {
    var s = String(t).replace(/\s+/g, '').replace(',', '.');
    if (s === '' || s === '-' || s === '.') return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  function request(immediate) {
    clearTimeout(timer);
    timer = setTimeout(run, immediate ? 0 : 450);
  }

  var FIXING = 'Мы уже знаем об этой ошибке и исправляем её. Попробуйте другие параметры или загляните позже.';

  /* ---------- опции: группы, пояснения, пометка «не влияет» ----------
     Опции из алгоритма идут одним длинным списком. Группируем их по смыслу,
     чтобы покупатель видел 3–4 блока вместо двадцати подряд идущих полей. */
  var OPTION_GROUPS = [
    { id: 'fit', title: 'Посадка и силуэт', names: ['opt_1', 'opt_2', 'fabric', 'opt_11', 'opt_31', 'opt_41', 'opt_183', 'opt_44', 'opt_43', 'opt_20', 'opt_10', 'waistdarts'] },
    { id: 'neck', title: 'Горловина и пройма', names: ['opt_5', 'opt_6', 'opt_7', 'opt_81', 'facing_t', 'facing_s', 'opt_40', 'opt_401', 'regulated'] },
    { id: 'close', title: 'Застёжка', names: ['opt_18', 'opt_21', 'opt_22'] },
    { id: 'trim', title: 'Рукав и отделка', names: ['opt_8', 'opt_26', 'ruffle', 'flounce', 'ruche', 'flare', 'opt_facing', 'facing_v'] },
  ];
  // Короткое пояснение к опции: что именно она меняет. Для незнакомых опций пояснения нет.
  var OPTION_HINTS = {
    opt_1: 'насколько тянется полотно — от этого зависят прибавки на свободное облегание',
    opt_2: 'насколько плотно изделие сидит по фигуре',
    opt_5: 'вырез спереди: круглая, V, квадратная, на бретелях',
    opt_6: 'вырез сзади',
    opt_7: 'углубление выреза на спине (drop cut)',
    opt_11: 'наклон плечевой линии — от квадратных плеч до сильно скошенных',
    opt_18: 'как застёгивается спинка: без шва, шов, пуговицы',
    opt_21: 'молния: нет, потайная, внахлёст, по центру',
    opt_22: 'длина застёжки-молнии',
    opt_31: 'линия низа: стандартная, закруглённая, асимметричная',
    opt_41: 'вытачки по талии или изделие без них',
    opt_44: 'нагрудная вытачка из бокового шва',
    opt_81: 'форма проймы: стандартная, половина плеча, спущенное плечо',
    opt_401: 'бретели на шею (холтер)',
    facing_t: 'чем обработана горловина: обтачка, окантовка, стойка',
    facing_s: 'чем обработана пройма',
    opt_8: 'длина рукава',
    opt_40: 'ширина бретели',
    opt_45: 'боди или цельный купальник (параметр конструктора)',
  };
  // Значение без подписи («109») показываем как «вариант 109», а не голым числом или пустой строкой
  function valueLabel(v) {
    var lb = v.label === undefined || v.label === null ? '' : String(v.label).trim();
    // «V, шаг 2» -> «V»: покупателю не нужен технический номер ступени
    lb = lb.replace(/,\s*шаг\s*\d+/i, '').trim();
    if (!lb || lb === String(v.value)) return 'вариант ' + v.value;
    return lb;
  }
  function optionSig(o) {
    return [o.name, o.title, o.usable === false ? 0 : 1, o.values ? o.values.map(function (v) { return [v.value, v.label]; }) : null, o.hint || ''];
  }

  // У боди в «Форме низа» остались варианты от платья (низ перед короче, стандартный, волна…).
  // Показываем только «низ трусов» — у боди свои номера. Если таких значений нет, показываем все.
  function visibleValues(vals) {
    var trus = (vals || []).filter(function (v) { return /низ трусов/i.test(String(v.label || '')); });
    return trus.length >= 2 ? trus : (vals || []);
  }

  // Опции формы (горловины, низ трусов): покупатель выбирает значение по картинкам,
  // как в мастерской — текстом эти формы не описать.
  var VARIANT_OPTIONS = {
    opt_5: { piece: 'front', part: 'top' },
    opt_6: { piece: 'back', part: 'top' },
    opt_31: { piece: 'hem', part: 'bottom' },
  };

  // Картинки значений опций (горловины, форма низа): строятся движком один раз и запоминаются на странице
  var variantCache = {};
  var variantBusy = {};
  // Предыдущий выбор: вместе с ним сервер сравнит чертежи и скажет, какие детали изменились
  var pendingPrev = null;
  // Воротник подключён автоматически: один раз ставим «Обработка горловины = стойка»
  var elementDefaultsDone = false;


  function run() {
    publishSelection();
    if (ctrl) ctrl.abort();
    ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var my = ++seq;
    var sentPrev = pendingPrev;
    pendingPrev = null;
    if (els.preview) els.preview.classList.add('is-loading');
    fetch(cfg.api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, selection: sel, prev: sentPrev }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (my !== seq) return;
      if (!res.ok) { showError(res.j && res.j.error === 'build_failed' ? FIXING : (res.j && res.j.error ? res.j.error : 'Не удалось получить чертёж')); return; }
      apply(res.j);
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;
      showError('Нет связи с сервером чертежей. Попробуйте позже.');
    });
  }

  // Выбор покупателя передаётся вместе с формой «В корзину»; сайт проверит его заново на сервере
  function publishSelection() {
    var f = document.querySelector('input[name="sk_selection"]');
    if (f) { try { f.value = JSON.stringify(sel); } catch (e) { /* нет */ } }
  }

  // На случай, если нажали «В корзину» раньше, чем сработал пересчёт, обновляем выбор прямо при отправке формы
  document.addEventListener('submit', publishSelection, true);

  // Enter в поле мерки не должен нажимать «В корзину»: убираем фокус, пересчёт уже запущен
  root.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') {
      e.preventDefault();
      e.target.blur();
    }
  });

  function showError(text) {
    if (!els.preview) { root.textContent = text; return; }
    els.preview.classList.remove('is-loading');
    failed(text);
  }

  // Чертёж не построился: вместо картинки — короткая надпись, под ней — что мы уже знаем об ошибке
  function failed(detail) {
    els.img.style.display = 'none';
    els.fail.style.display = '';
    els.status.textContent = detail === FIXING ? FIXING : (detail || FIXING);
  }

  // Подсветка полей, из-за которых не построилось
  function markBad(fields) {
    if (!els.measures) return;
    var set = {};
    (fields || []).forEach(function (k) { set[k] = true; });
    var ins = els.measures.querySelectorAll('[data-sk-measure]');
    Array.prototype.forEach.call(ins, function (inp) {
      var bad = !!set[inp.getAttribute('data-sk-measure')];
      inp.style.borderColor = bad ? '#b3261e' : '';
      inp.style.background = bad ? '#fff5f4' : '';
    });
  }

  function okShown() {
    els.img.style.display = '';
    els.fail.style.display = 'none';
  }

  // «Что изменилось»: после смены опции сервер сравнивает чертёж с прежним и называет изменившиеся детали
  var changedTimer = null;
  function showChanged(names) {
    if (!els.changed) return;
    clearTimeout(changedTimer);
    els.changed.textContent = 'Что изменилось: ' + names.join(', ');
    els.changed.style.display = '';
    if (els.preview) {
      els.preview.classList.add('is-flash');
      setTimeout(function () { els.preview.classList.remove('is-flash'); }, 900);
    }
    changedTimer = setTimeout(function () { els.changed.style.display = 'none'; }, 6000);
  }

  function apply(j) {
    form = j.form;
    if (startFigure === undefined) startFigure = form.figure;
    // Воротник на сайте подключается сам (выбора нет): сразу ставим обработку горловины «стойка»,
    // иначе его деталь не строится и воротник «пропадает».
    if (!elementDefaultsDone) {
      elementDefaultsDone = true;
      var hasCollar = (form.elements || []).some(function (e) { return e.kind === 'collar' && e.selected; });
      var ft = (form.options || []).filter(function (o) { return o.name === 'facing_t'; })[0];
      if (hasCollar && ft && sel.options.facing_t === undefined) {
        sel.options.facing_t = 5;
        request(true);
        return;
      }
    }
    if (!els.preview) build();
    els.preview.classList.remove('is-loading');
    if (j.error) {
      var ptxt = j.problem && j.problem.text ? j.problem.text : (j.error === 'build_failed' ? FIXING : 'Чертёж не построился: ' + j.error);
      failed(ptxt);
      markBad(j.problem && j.problem.fields);
    } else {
      okShown();
      markBad(null);
      els.status.textContent = '';
      els.img.src = j.kind === 'svg' ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(j.image) : j.image;
      if (j.changed && j.changed.length) showChanged(j.changed);
      syncMobileBar();
    }
    syncFigure();
    if (els.groupNote) {
      var gm = form.garment;
      var gtxt = '';
      if (gm) {
        if (gm.group !== 'women' || gm.known) gtxt = gm.title + (gm.known ? '' : ' · группа не указана');
        else if (cfg.admin) gtxt = 'Группа не указана в алгоритме — показаны женские размеры';
      }
      els.groupNote.textContent = gtxt;
    }
    syncEases();
    syncAllowances();
    syncSpecs();
    els.modeNote.textContent = form.mode === 'ready' ? 'Готовое изделие: лекала как на образце, меняется только размер.' : 'Конструктор: выберите размер, элементы и посадку — лекала построятся под вас.';
    syncReadonlyEases();
    syncOptions();
    syncElements();
    syncGallery();
    window.StroyKroyConfigurator = { model: cfg.model, selection: sel, form: form };
  }

  /* ---------- галерея: фото товара переезжают в левую колонку над чертежом ----------
     Фото основы берём из поля товара; когда выбран элемент (рукав и т. п.) с фото, показываем фото элемента. */
  var gallery = null;      // { box, main, row }
  var basePhotos = [];     // фото основы: [{src, alt}]
  var gallerySig = null;
  function elementPhotoList() {
    var all = cfg.elementPhotos || {};
    var chosen = form ? form.elements || [] : [];
    for (var i = 0; i < chosen.length; i++) {
      var e = chosen[i];
      var urls = all[e.kind] && all[e.kind][e.selected];
      if (urls && urls.length) return urls.map(function (u) { return { src: u, alt: '' }; });
    }
    return null;
  }
  function showPhotos(list) {
    if (!gallery) return;
    var sig = list.map(function (x) { return x.src; }).join('|');
    if (sig === gallerySig) return;
    gallerySig = sig;
    gallery.row.textContent = '';
    gallery.box.style.display = list.length ? '' : 'none';
    if (!list.length) return;
    gallery.main.src = list[0].src; gallery.main.alt = list[0].alt;
    gallery.row.style.display = list.length > 1 ? '' : 'none';
    list.forEach(function (it, i) {
      var t = h('button', { type: 'button', class: 'sk-gallery__thumb' + (i === 0 ? ' is-active' : '') }, [h('img', { src: it.src, alt: it.alt })]);
      t.addEventListener('click', function () {
        gallery.main.src = it.src; gallery.main.alt = it.alt;
        Array.prototype.forEach.call(gallery.row.children, function (c) { c.classList.remove('is-active'); });
        t.classList.add('is-active');
      });
      gallery.row.appendChild(t);
    });
  }
  /* ---------- технический рисунок слоями: основа + выбранные элементы, привязанные по двум точкам ---------- */
  var sketchImgs = {};
  function loadImg(src, cb) {
    var rec = sketchImgs[src];
    if (rec && rec.done) return cb(rec.img);
    if (rec) return rec.cbs.push(cb);
    rec = sketchImgs[src] = { img: new Image(), cbs: [cb], done: false };
    rec.img.onload = rec.img.onerror = function () { rec.done = true; rec.cbs.splice(0).forEach(function (f) { f(rec.img); }); };
    rec.img.src = src;
  }
  function pairOf(p, i) { i = i || 0; return p && p.length >= i + 2 && p[i] && p[i + 1] ? [p[i], p[i + 1]] : null; }
  function similarity(e, b, mirror) {
    var ex = e[1].x - e[0].x, ey = e[1].y - e[0].y, bx = b[1].x - b[0].x, by = b[1].y - b[0].y;
    var le = Math.hypot(ex, ey), lb = Math.hypot(bx, by);
    if (le < 1e-6 || lb < 1e-6) return null;
    var k = lb / le, a, c, th;
    if (mirror) {
      th = Math.atan2(by, bx) + Math.atan2(ey, ex); a = k * Math.cos(th); c = k * Math.sin(th);
      return [a, c, c, -a, b[0].x - (a * e[0].x + c * e[0].y), b[0].y - (c * e[0].x - a * e[0].y)];
    }
    th = Math.atan2(by, bx) - Math.atan2(ey, ex); a = k * Math.cos(th); c = k * Math.sin(th);
    return [a, c, -c, a, b[0].x - (a * e[0].x - c * e[0].y), b[0].y - (c * e[0].x + a * e[0].y)];
  }
  // рисунок элемента для текущего значения его опции (длина рукава): нет своего — основной
  function sketchFor(es) {
    if (es && es.variantOption && es.variants) {
      var o = (form ? form.options || [] : []).filter(function (x) { return x.name === es.variantOption; })[0];
      var v = o ? o.value : sel.options[es.variantOption];
      var vs = es.variants[String(v)];
      if (vs) return { src: vs.src, w: vs.w, h: vs.h, points: vs.points, behind: es.behind };
    }
    return es;
  }
  // рисунок основы для текущего значения опции (горловина, длина, силуэт): варианты у переда и у спины свои
  function baseView(view) {
    var b = cfg.sketch;
    if (!b) return null;
    var v = view === 'back' ? b.back : b;
    if (v && v.variantOption && v.variants) {
      var o = (form ? form.options || [] : []).filter(function (x) { return x.name === v.variantOption; })[0];
      var val = o ? o.value : (sel.options ? sel.options[v.variantOption] : undefined);
      var vs = v.variants[String(val)];
      if (vs) {
        if (v.variantMode === 'overlay') return Object.assign({}, v, { patch: vs });
        return Object.assign({}, v, { src: vs.src, w: vs.w, h: vs.h });
      }
    }
    return v;
  }
  // куда приклеить: рукав — две точки на правой пройме, левая получается зеркально (относительно вертикали через середину основы)
  function sideFits(kind, a, W) {
    if (!a) return [];
    if (kind !== 'sleeve') { var p = pairOf(a, 0); return p ? [{ to: p, mirror: false }] : []; }
    if (a.length >= 4) {
      var r4 = [];
      [0, 2].forEach(function (i) { var q = pairOf(a, i); if (q) r4.push({ to: q, mirror: i === 2 }); });
      return r4;
    }
    var r = pairOf(a, 0);
    if (!r) return [];
    return [{ to: r, mirror: false }, { to: [{ x: W - r[0].x, y: r[0].y }, { x: W - r[1].x, y: r[1].y }], mirror: true }];
  }
  // view: 'front' | 'back'; у основы и у каждого элемента вид сзади лежит во вложенном поле back
  function viewOf(sk, view) { return sk ? (view === 'back' ? sk.back : sk) : null; }
  function sketchLayers(view) {
    var sk = baseView(view), all = cfg.elementSketches || {};
    if (!sk || !sk.src) return null;
    var layers = [];
    (form ? (form.elements || []).concat(form.fixedElements || []) : []).forEach(function (e) {
      var es = sketchFor(viewOf(all[e.kind] && all[e.kind][e.selected], view));
      var pts = es && pairOf(es.points);
      sideFits(e.kind, sk.anchors && sk.anchors[e.kind], sk.w).forEach(function (f) {
        var m = pts ? similarity(pts, f.to, f.mirror) : null;
        if (es && m) layers.push({ src: es.src, w: es.w, h: es.h, m: m, behind: !!es.behind });
      });
    });
    return layers;
  }
  // -------- выбранная горловина (или низ) на скетче: движок отдаёт контур детали в её координатах,
  // а мы растягиваем его на силуэт скетча (альфа-рамку картинки) и рисуем поверх основы
  var alphaBoxCache = {};
  function alphaBoxOf(src, im, w, h) {
    if (alphaBoxCache[src]) return alphaBoxCache[src];
    try {
      var cw = 300, ch = Math.max(1, Math.round(300 * im.naturalHeight / im.naturalWidth));
      var c = document.createElement("canvas"); c.width = cw; c.height = ch;
      var x = c.getContext("2d"); x.drawImage(im, 0, 0, cw, ch);
      var d = x.getImageData(0, 0, cw, ch).data;
      var mnX = cw, mnY = ch, mxX = -1, mxY = -1;
      for (var yy = 0; yy < ch; yy++) for (var xx = 0; xx < cw; xx++) {
        if (d[(yy * cw + xx) * 4 + 3] > 8) { if (xx < mnX) mnX = xx; if (xx > mxX) mxX = xx; if (yy < mnY) mnY = yy; if (yy > mxY) mxY = yy; }
      }
      if (mxX < 0) { alphaBoxCache[src] = null; return null; }
      var box = { x0: mnX / cw * w, y0: mnY / ch * h, w: (mxX - mnX + 1) / cw * w, h: (mxY - mnY + 1) / ch * h };
      alphaBoxCache[src] = box; return box;
    } catch (e) { alphaBoxCache[src] = null; return null; }
  }
  // какой контур рисовать поверх скетча для текущего вида и значения опции
  function neckOverlay(view) {
    var b = cfg.sketch; if (!b) return null;
    var name = (view === "back" ? (b.back && b.back.variantOption) : b.variantOption) || (view === "back" ? "opt_6" : "opt_5");
    if (!VARIANT_OPTIONS[name]) return null;
    var c = variantCache[String(cfg.model || "") + "|" + name];
    if (!c || !c.pieces) return null;
    var o = (form ? form.options || [] : []).filter(function (x) { return x.name === name; })[0];
    var val = o ? o.value : (sel.options ? sel.options[name] : undefined);
    var svg = c.pieces[String(val)];
    var band = c.bands && c.bands[String(val)];
    var neck = c.necks && c.necks[String(val)];
    return svg ? {
      url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
      bandUrl: band ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(band) : null,
      neckUrl: neck ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(neck) : null,
      neckPts: c.neckPts && c.neckPts[String(val)] ? c.neckPts[String(val)] : null,
      bbox: c.bbox
    } : null;
  }
  // линия низа (форма трусов/низа) для текущего значения opt_31
  function hemOverlay(view) {
    var b = cfg.sketch; if (!b) return null;
    var name = "opt_31";
    if (!VARIANT_OPTIONS[name]) return null;
    var c = variantCache[String(cfg.model || "") + "|" + name];
    if (!c || !c.hemPts) return null;
    var o = (form ? form.options || [] : []).filter(function (x) { return x.name === name; })[0];
    var val = o ? o.value : (sel.options ? sel.options[name] : undefined);
    var pts = (view === "back" && c.hemPtsBack ? c.hemPtsBack[String(val)] : c.hemPts[String(val)]);
    var sk = view === "back" ? (b.back || null) : b;
    return pts && sk && sk.calibBottom ? { pts: pts, calib: sk.calibBottom } : null;
  }
  var sketchCache = {}; // view → { sig, url }
  function renderSketch(view, done) {
    var sk = baseView(view);
    var layers = sketchLayers(view);
    if (!layers) { sketchCache[view] = null; return done(null); }
    var patch = sk.patch || null;
    var neck = neckOverlay(view);
    var useCalib = !!(sk.calib && sk.calib.w > 0 && sk.calib.h > 0 && neck && neck.neckUrl);
    var neckSrc = neck ? (useCalib ? neck.neckUrl : neck.url) : null;
    var hem = hemOverlay(view);
    var sig = sk.src + '|' + (patch ? patch.src : '') + '|' + (neckSrc || '') + '|' + (hem ? 'h' + hem.pts.length + hem.calib.x : '') + '|' + layers.map(function (l) { return l.src + l.m.join(','); }).join('|');
    if (sketchCache[view] && sketchCache[view].sig === sig) return done(sketchCache[view].url);
    var todo = [sk.src].concat(patch ? [patch.src] : []).concat(neckSrc ? [neckSrc] : []).concat(layers.map(function (l) { return l.src; }));
    var left = todo.length;
    todo.forEach(function (u) {
      loadImg(u, function () {
        if (--left) return;
        var W = sk.w, H = sk.h;
        // рамка включает всё, что выступает за основу (рукава уходят наружу)
        var x0 = 0, y0 = 0, x1 = W, y1 = H;
        layers.forEach(function (l) {
          [[0, 0], [l.w, 0], [0, l.h], [l.w, l.h]].forEach(function (c) {
            var X = l.m[0] * c[0] + l.m[2] * c[1] + l.m[4], Y = l.m[1] * c[0] + l.m[3] * c[1] + l.m[5];
            x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
          });
        });
        var pad = 0.02 * Math.max(x1 - x0, y1 - y0); x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
        var scale = Math.min(1, 1400 / Math.max(x1 - x0, y1 - y0));
        var cv = document.createElement('canvas');
        cv.width = Math.round((x1 - x0) * scale); cv.height = Math.round((y1 - y0) * scale);
        var ctx = cv.getContext('2d'); // фон не заливаем: прозрачный, а заливка — внутри самого рисунка
        function draw(src, w, h, m) {
          var im = sketchImgs[src].img;
          if (!im.naturalWidth) return;
          ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
          if (m) ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
          ctx.drawImage(im, 0, 0, w, h);
        }
        layers.filter(function (l) { return l.behind; }).forEach(function (l) { draw(l.src, l.w, l.h, l.m); });
        draw(sk.src, W, H, null);
        // выбранная горловина/низ: контур детали растягиваем на силуэт скетча
        if (neck) {
          var nim = sketchImgs[neckSrc] && sketchImgs[neckSrc].img;
          var box = null, cal = sk.anchors && sk.anchors.neck;
          if (useCalib) {
            // Калибровка из мастерской: прямоугольник на рисунке, куда положить область горловины
            var cb = sk.calib;
            box = { x0: cb.x * W / sk.w, y0: cb.y * H / sk.h, w: cb.w * W / sk.w, h: cb.h * H / sk.h };
          }
          if (!box) box = alphaBoxOf(sk.src, sketchImgs[sk.src].img, W, H);
          ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
          if (useCalib && box && neck.neckPts && neck.neckPts.length > 1) {
            // Сначала стираем горловину, нарисованную на скетче (закрываем старую), потом рисуем новую
            ctx.globalCompositeOperation = "destination-out";
            ctx.beginPath();
            neck.neckPts.forEach(function (q, i) {
              var X = box.x0 + q[0] * box.w, Y = box.y0 + q[1] * box.h;
              if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
            });
            ctx.closePath();
            ctx.fill();
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.globalCompositeOperation = "source-over";
            // Линию выреза рисуем сами: толщина и цвет — как у рисунка (иначе растянутый SVG жирнее/зелёный)
            ctx.beginPath();
            neck.neckPts.forEach(function (q, i) {
              var X = box.x0 + q[0] * box.w, Y = box.y0 + q[1] * box.h;
              if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
            });
            ctx.strokeStyle = "#333";
            ctx.lineWidth = 1;
            ctx.lineJoin = "round";
            ctx.stroke();
          } else if (box && nim && nim.naturalWidth) {
            ctx.drawImage(nim, box.x0, box.y0, box.w, box.h);
          }
          if (hem) {
            var hb = { x0: hem.calib.x * W / sk.w, y0: hem.calib.y * H / sk.h, w: hem.calib.w * W / sk.w, h: hem.calib.h * H / sk.h };
            // стираем линию низа, нарисованную на скетче, чтобы не было двух линий
            ctx.globalCompositeOperation = "destination-out";
            ctx.beginPath();
            hem.pts.forEach(function (q, i) {
              var X = hb.x0 + q[0] * hb.w, Y = hb.y0 + q[1] * hb.h;
              if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
            });
            ctx.lineWidth = 5;
            ctx.lineJoin = "round";
            ctx.stroke();
            ctx.globalCompositeOperation = "source-over";
            ctx.beginPath();
            hem.pts.forEach(function (q, i) {
              var X = hb.x0 + q[0] * hb.w, Y = hb.y0 + q[1] * hb.h;
              if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
            });
            ctx.strokeStyle = "#333";
            ctx.lineWidth = 1;
            ctx.lineJoin = "round";
            ctx.stroke();
          }
        }
        if (patch) draw(patch.src, patch.w || W, patch.h || H, null);
        layers.filter(function (l) { return !l.behind; }).forEach(function (l) { draw(l.src, l.w, l.h, l.m); });
        var url = null;
        try { url = cv.toDataURL('image/png'); sketchCache[view] = { sig: sig, url: url }; } catch (e) { sketchCache[view] = null; }
        done(url);
      });
    });
  }
  var syncToken = 0;
  function syncGallery() {
    if (!gallery) return;
    var token = ++syncToken;
    var photos = elementPhotoList() || basePhotos;
    renderSketch('front', function (front) {
      if (token !== syncToken) return;
      renderSketch('back', function (back) {
        if (token !== syncToken) return;
        var pics = [];
        if (front) pics.push({ src: front, alt: 'Технический рисунок, вид спереди' });
        if (back) pics.push({ src: back, alt: 'Технический рисунок, вид сзади' });
        showPhotos(pics.concat(photos));
      });
    });
  }
  function buildGallery() {
    var field = document.querySelector('.field--name-field-photos');
    if (field) {
      Array.prototype.forEach.call(field.querySelectorAll('img'), function (im) { if (im.getAttribute('src')) basePhotos.push({ src: im.getAttribute('src'), alt: im.getAttribute('alt') || '' }); });
      field.style.display = 'none';
    }
    if (!basePhotos.length && !Object.keys(cfg.elementPhotos || {}).length && !cfg.sketch) return null;
    var main = h('img', { src: '', alt: '' });
    var row = h('div', { class: 'sk-gallery__thumbs' });
    var box = h('div', { class: 'sk-gallery' }, [h('div', { class: 'sk-gallery__main' }, [main]), row]);
    gallery = { box: box, main: main, row: row };
    syncGallery();
    return box;
  }

  /* ---------- размеры готового изделия (spec): считаются по построению, меняются вместе с выбором ---------- */
  var specSig = null;
  function syncSpecs() {
    var list = form.specs || [];
    var sig = JSON.stringify(list.map(function (x) { return x.name; }));
    if (sig !== specSig) {
      specSig = sig;
      els.specBox.textContent = '';
      if (!list.length) return;
      var det = h('details', { open: 'open' });
      det.appendChild(h('summary', { text: 'Размеры готового изделия' }));
      list.forEach(function (x) {
        det.appendChild(h('div', { class: 'sk-row sk-row--ro' }, [h('span', { text: x.title }), h('span', { class: 'sk-ro', 'data-spec': x.name, text: '' })]));
      });
      els.specBox.appendChild(det);
    }
    list.forEach(function (x) {
      var n = els.specBox.querySelector('[data-spec="' + x.name + '"]');
      if (n) n.textContent = fmt(x.value) + ' ' + (x.unit || 'см');
    });
  }

  /* ---------- «Мои мерки»: только для вошедших на сайт (гостю блок не показывается) ---------- */
  var SAVED = '/stroykroy/saved';
  var csrf = null;
  function token() {
    if (csrf) return Promise.resolve(csrf);
    return fetch('/session/token', { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (t) { csrf = t; return t; });
  }
  function api(method, url, body) {
    return token().then(function (t) {
      return fetch(url, {
        method: method, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': t },
        body: body ? JSON.stringify(body) : undefined
      });
    }).then(function (r) { return r.json().catch(function () { return { ok: false }; }).then(function (j) { j.status = r.status; return j; }); });
  }
  var mineSel = null, mineList = null;
  function initMine() {
    fetch(SAVED + '?kind=body', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) {
      if (!r.ok) throw new Error('guest');
      return r.json();
    }).then(function (j) {
      if (!j || !j.ok) return;
      els.mine.style.display = '';
      renderMine(j.items);
    }).catch(function () { /* гость: ничего не показываем */ });
  }
  function renderMine(items) {
    mineList = items;
    els.mine.textContent = '';
    els.mine.appendChild(h('h3', { text: 'Мои мерки' }));
    mineSel = h('select', {});
    mineSel.appendChild(h('option', { value: '', text: items.length ? 'Выбрать сохранённые…' : 'Пока ничего не сохранено' }));
    items.forEach(function (it) { mineSel.appendChild(h('option', { value: String(it.id), text: it.name })); });
    mineSel.addEventListener('change', function () {
      var it = items.filter(function (x) { return String(x.id) === mineSel.value; })[0];
      if (it) applyBody(it.data);
    });
    var save = h('button', { type: 'button', class: 'sk-mine__btn', text: 'Сохранить текущие' });
    save.addEventListener('click', saveBody);
    var del = h('button', { type: 'button', class: 'sk-mine__btn sk-mine__btn--del', text: 'Удалить выбранные' });
    del.addEventListener('click', function () {
      var id = mineSel.value;
      if (!id) return;
      var it = items.filter(function (x) { return String(x.id) === id; })[0];
      if (!window.confirm('Удалить «' + (it ? it.name : '') + '»?')) return;
      api('DELETE', SAVED + '/' + id).then(function (j) { if (j.ok) reloadMine(); });
    });
    els.mine.appendChild(mineSel);
    els.mine.appendChild(h('div', { class: 'sk-mine__row' }, [save, del]));
    els.mineMsg = h('div', { class: 'sk-hint' });
    els.mine.appendChild(els.mineMsg);
  }
  function reloadMine(selectId) {
    fetch(SAVED + '?kind=body', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) { renderMine(j.items); if (selectId) mineSel.value = String(selectId); }
    });
  }
  function applyBody(d) {
    if (!d) return;
    if (d.figure) {
      sel.figure = d.figure; sel.measurements = null; sel.height = null; sel.bust = null;
    } else {
      sel.figure = null; sel.height = d.height; sel.bust = d.bust; sel.measurements = d.measurements || {};
    }
    measuresRendered = false; bodyShown = null;
    request(true);
  }
  function saveBody() {
    if (!form) return;
    var data;
    if (form.figure) data = { figure: form.figure };
    else {
      data = { figure: null, height: form.height, bust: form.bust, measurements: {} };
      form.measurements.forEach(function (m) { data.measurements[m.key] = m.value; });
    }
    var name = window.prompt(form.figure ? 'Название (типовой размер ' + form.figure + ')' : 'Название для ваших мерок (например, «Я» или «Дочь»)', '');
    if (name === null) return;
    name = name.trim();
    if (!name) return;
    api('POST', SAVED, { kind: 'body', name: name, data: data }).then(function (j) {
      if (j.ok) { reloadMine(j.id); setTimeout(function () { if (els.mineMsg) els.mineMsg.textContent = j.replaced ? 'Обновлено.' : 'Сохранено.'; }, 300); }
      else if (els.mineMsg) els.mineMsg.textContent = j.error || 'Не удалось сохранить';
    });
  }

  /* ---------- построение формы (один раз) ---------- */
  function build() {
    root.textContent = '';
    var left = h('div', {});
    var right = h('div', { class: 'sk-cfg__preview' });

    // Типовой размер
    left.appendChild(h('h3', { text: 'Размер' }));
    els.figure = h('select', {});
    left.appendChild(els.figure);
    els.mySize = h('button', { type: 'button', text: '★ Сделать моим размером' });
    els.mySize.style.cssText = 'margin:2px 0 6px;padding:2px 7px;font-size:11px;border:1px solid #c7d6cd;background:#fff;border-radius:4px;cursor:pointer';
    els.mySize.addEventListener('click', function () {
      var id = form && form.figure;
      if (!id) return;
      try { localStorage.setItem('skDefaultFigure', id); } catch (e) { /* нет */ }
      els.figure.innerHTML = '';
      request(true);
    });
    left.appendChild(els.mySize);
    els.groupNote = h('div', { class: 'sk-hint' });
    left.appendChild(els.groupNote);
    els.figure.addEventListener('change', function () {
      if (els.figure.value === '') return;
      sel.figure = els.figure.value;
      sel.measurements = null; sel.height = null; sel.bust = null;
      measuresRendered = false;
      request(true);
    });
    els.body = h('div', { class: 'sk-grid2' });
    left.appendChild(els.body);

    els.measures = h('div', {});
    left.appendChild(els.measures);
    els.mine = h('div', { class: 'sk-mine', style: 'display:none' });
    left.appendChild(els.mine);
    initMine();

    // Опции и элементы
    els.elements = h('div', {});
    els.options = h('div', {});
    left.appendChild(els.elements);
    left.appendChild(els.options);
    els.easeBox = h('div', {});
    left.appendChild(els.easeBox);
    // Справочные прибавки (без полей ввода) — в самом низу формы, после всего, что покупатель может менять
    els.specBox = h('div', {});
    left.appendChild(els.specBox);
    els.roBox = h('div', {});
    left.appendChild(els.roBox);

    // Припуски: у готового изделия — галочка, у конструктора — поля по списку из файла Leko
    els.modeNote = h('div', { class: 'sk-hint' });
    left.insertBefore(els.modeNote, left.firstChild);
    els.allowBox = h('div', {});
    left.appendChild(els.allowBox);

    var gal = buildGallery();
    var wrap = h('div', { class: 'sk-cfg' }, [left]);
    root.appendChild(wrap);

    els.img = h('img', { alt: 'Образец лекал', draggable: 'false' });
    els.img.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    els.status = h('div', { class: 'sk-cfg__status' });
    els.fail = h('div', { class: 'sk-cfg__fail', text: 'Чертёж для этих параметров не построился', style: 'display:none' });
    right.appendChild(els.img);
    right.appendChild(els.fail);
    right.appendChild(els.status);
    // кнопка «во весь экран»: чертёж открывается поверх страницы, без обрезки по краям
    var fsBtn = h('button', { type: 'button', class: 'sk-fs-btn', title: 'Во весь экран', 'aria-label': 'Во весь экран', text: '⛶' });
    fsBtn.addEventListener('click', openFullscreen);
    right.appendChild(fsBtn);
    els.changed = h('div', { class: 'sk-cfg__changed', style: 'display:none' });
    right.appendChild(els.changed);
    right.appendChild(h('div', { class: 'sk-cfg__note', text: 'Лекала строятся по вашим меркам: после оплаты вы получите файлы PDF (для печати на A4, A3, A0 и в натуральную величину) и DXF (в том числе в формате AAMA).' }));
    els.preview = right;
    twoCols(right, gal);
    buildMobileBar();
    widen();
  }

  /* ---------- чертёж во весь экран ---------- */
  function openFullscreen() {
    if (!els.img || !els.img.src) return;
    var box = h('div', { class: 'sk-fs', role: 'dialog', 'aria-label': 'Чертёж во весь экран' });
    var im = h('img', { src: els.img.src, alt: 'Образец лекал' });
    var close = h('button', { type: 'button', class: 'sk-fs__close', text: 'Закрыть ✕' });
    box.appendChild(im);
    box.appendChild(close);
    document.body.appendChild(box);
    document.body.classList.add('sk-fs-open');
    function done() {
      box.parentNode && box.parentNode.removeChild(box);
      document.body.classList.remove('sk-fs-open');
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') done(); }
    close.addEventListener('click', done);
    box.addEventListener('click', function (e) { if (e.target === box) done(); });
    document.addEventListener('keydown', onKey);
    // на большом экране просим картинку в большем разрешении: сразу показываем прежнюю, затем подменяем
    if (window.fetch) {
      fetch(cfg.api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, selection: sel, width: 1600 })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.image && box.parentNode) im.src = j.image;
      }).catch(function () { /* осталась картинка из превью */ });
    }
  }

  /* ---------- телефон: чертёж уменьшается и закрепляется полоской сверху при прокрутке ---------- */
  var mbar = null;
  function buildMobileBar() {
    if (mbar) return;
    var bar = h('div', { class: 'sk-mbar', 'aria-hidden': 'true' });
    var img = h('img', { alt: 'Образец лекал' });
    var open = h('button', { type: 'button', class: 'sk-mbar__open', text: 'Развернуть' });
    bar.appendChild(img);
    bar.appendChild(open);
    open.addEventListener('click', function (e) {
      e.stopPropagation();
      if (els.preview) window.scrollTo({ top: els.preview.getBoundingClientRect().top + window.pageYOffset - 8, behavior: 'smooth' });
    });
    document.body.appendChild(bar);
    mbar = { bar: bar, img: img };
    window.addEventListener('scroll', syncMobileBar, { passive: true });
    window.addEventListener('resize', syncMobileBar);
  }
  function syncMobileBar() {
    if (!mbar || !els.preview || !els.img) return;
    var mobile = window.matchMedia('(max-width: 899px)').matches;
    var r = els.preview.getBoundingClientRect();
    var show = mobile && !!els.img.src && r.bottom < 4 && window.pageYOffset > 240;
    mbar.bar.classList.toggle('is-on', show);
    mbar.bar.setAttribute('aria-hidden', show ? 'false' : 'true');
    if (mbar.img.getAttribute('src') !== els.img.src) mbar.img.setAttribute('src', els.img.src);
  }

  /* ---------- раскладка страницы: слева только чертёж, справа всё остальное ---------- */
  var wideEl = root;
  function twoCols(preview, top) {
    try {
      var form = document.querySelector('form[id^="commerce-order-item-add-to-cart-form"], form.commerce-order-item-add-to-cart-form');
      var C = root.parentElement;
      while (C && C !== document.body && !(form && C.contains(form))) C = C.parentElement;
      if (!C || C === document.body || C === document.documentElement) C = root.parentElement;
      var outer = h('div', { class: 'sk-productwrap' });
      var grid = h('div', { class: 'sk-product' });
      var lc = h('div', { class: 'sk-product__left' });
      var rc = h('div', { class: 'sk-product__right' });
      grid.appendChild(lc); grid.appendChild(rc);
      // сверху — фото и технический рисунок на всю ширину; ниже слева чертёж (остаётся на экране при прокрутке), справа форма
      if (top) outer.appendChild(top);
      outer.appendChild(grid);
      C.insertBefore(outer, C.firstChild);
      Array.prototype.slice.call(C.childNodes).forEach(function (n) { if (n !== outer) rc.appendChild(n); });
      lc.appendChild(preview);
      root.style.width = ''; root.style.marginLeft = '';
      wideEl = outer;
      // Тема держит карточку товара в <article class="… overflow-hidden">, а overflow у предка ломает
      // position: sticky — чертёж уезжал вверх при прокрутке. Снимаем обрезку только у этой карточки.
      var art = (root.closest && root.closest('article')) || (C.closest && C.closest('article'));
      if (art) art.classList.add('sk-no-clip');
      updateStickyTop();
      syncMobileBar();
    } catch (e) { /* раскладка не удалась — страница остаётся как есть */ }
  }

  var measuresRendered = false;
  var bodyShown = false;

  /* ---------- типовой размер и мерки ---------- */
  function syncFigure() {
    // список фигур — один раз
    if (!els.figure.options.length) {
      els.figure.appendChild(h('option', { value: '', text: 'Свои мерки' }));
      form.figures.forEach(function (g) {
        var og = h('optgroup', { label: g.title });
        g.items.forEach(function (id) { og.appendChild(h('option', { value: id, text: (id === defaultFigure() ? '★ ' : '') + id })); });
        els.figure.appendChild(og);
      });
    }
    els.figure.value = form.figure || '';
    if (!measuresRendered || els.measures.getAttribute('data-fig') !== (form.figure || '')) renderMeasures();
    measuresRendered = true;
  }

  function numberField(label, value, onValue, lo, hi) {
    var inp = h('input', { type: 'text', inputmode: 'decimal', value: fmt(value) });
    var hint = h('div', { class: 'sk-hint sk-hint--bad', style: 'display:none' });
    var last = value;
    function rangeText() { return 'Допустимо от ' + fmt(lo) + ' до ' + fmt(hi); }
    inp.addEventListener('input', function () {
      var v = parse(inp.value);
      if (v === null) { hint.textContent = 'Введите число'; hint.style.display = ''; return; }
      if (v < lo || v > hi) { hint.textContent = rangeText(); hint.style.display = ''; return; }
      hint.style.display = 'none';
      last = v;
      onValue(v);
      request();
    });
    inp.addEventListener('blur', function () {
      var v = parse(inp.value);
      if (v === null) { inp.value = fmt(last); hint.style.display = 'none'; return; }
      var clamped = Math.min(hi, Math.max(lo, v));
      inp.value = fmt(clamped);
      if (v < lo || v > hi) {
        hint.textContent = rangeText();
        hint.style.display = '';
        setTimeout(function () { hint.style.display = 'none'; }, 2500);
      } else {
        hint.style.display = 'none';
      }
      if (clamped !== last) { last = clamped; onValue(clamped); request(); }
    });
    return h('div', {}, [h('label', { text: label }), inp, hint]);
  }

  function ensureCustom() {
    // первая правка: фиксируем все текущие значения, дальше считаем «по своим меркам»
    if (sel.figure !== null || !sel.measurements) {
      sel.measurements = {};
      form.measurements.forEach(function (m) { sel.measurements[m.key] = m.value; });
      sel.height = form.height; sel.bust = form.bust;
      sel.figure = null;
      if (startFigure) sel.fromFigure = startFigure;
      els.measures.setAttribute('data-fig', ''); // перерисовывать поля при вводе не нужно
    }
  }

  // Вернуться к типовому размеру, с которым покупатель пришёл на страницу
  function resetToFigure() {
    if (!startFigure) return;
    sel.figure = startFigure;
    sel.measurements = null;
    sel.height = null;
    sel.bust = null;
    measuresRendered = false;
    request(true);
  }

  function renderMeasures() {
    els.measures.textContent = '';
    els.measures.setAttribute('data-fig', form.figure || '');
    var lim = form.limits || {};
    var det = h('details', { open: 'open' });
    det.appendChild(h('summary', { text: 'Мерки, см' }));

    // Рост и обхват груди — такие же строки общего списка. Правка переключает на «свои мерки».
    function baseRow(key, label, value, hardLo, hardHi, base, apply) {
      var inp = h('input', { type: 'text', inputmode: 'decimal', value: fmt(value) });
      inp.setAttribute('data-sk-measure', key);
      var bad = h('div', { class: 'sk-hint sk-hint--bad', style: 'display:none' });
      var last = value;
      inp.addEventListener('input', function () {
        var v = parse(inp.value);
        if (v === null || v < hardLo || v > hardHi) { bad.textContent = 'Допустимо от ' + fmt(hardLo) + ' до ' + fmt(hardHi); bad.style.display = ''; return; }
        bad.style.display = 'none';
        last = v;
        apply(v);
        request();
      });
      inp.addEventListener('blur', function () {
        var v = parse(inp.value);
        if (v === null) { inp.value = fmt(last); bad.style.display = 'none'; return; }
        var c = Math.min(hardHi, Math.max(hardLo, v));
        inp.value = fmt(c);
        if (v !== c) {
          bad.textContent = 'Допустимо от ' + fmt(hardLo) + ' до ' + fmt(hardHi);
          bad.style.display = '';
          setTimeout(function () { bad.style.display = 'none'; }, 2500);
        }
        if (c !== last) { last = c; apply(c); request(); }
      });
      det.appendChild(h('div', { class: 'sk-row' }, [h('span', { text: label }), inp]));
      det.appendChild(bad);
      if (base && base[0] !== undefined && base[1] !== undefined) {
        det.appendChild(h('div', { class: 'sk-hint', text: 'в типовой базе от ' + fmt(base[0]) + ' до ' + fmt(base[1]) }));
      }
    }

    baseRow('rz1', 'Рост', form.height, 90, 230, lim.height, function (v) { ensureCustom(); sel.height = v; });
    baseRow('rz16', 'Обхват груди', form.bust, 50, 200, lim.bust, function (v) { ensureCustom(); sel.bust = v; });

    if (form.measurements.length) {
      form.measurements.forEach(function (m) {
        var inp = h('input', { type: 'text', inputmode: 'decimal', value: fmt(m.value) });
        var bad = h('div', { class: 'sk-hint sk-hint--bad', style: 'display:none', text: 'Введите число от 1 до 400' });
        var last = m.value;
        inp.setAttribute('data-sk-measure', m.key);
        inp.addEventListener('input', function () {
          var v = parse(inp.value);
          if (v === null || v <= 0 || v >= 400) { bad.style.display = ''; return; }
          bad.style.display = 'none';
          ensureCustom();
          last = v;
          sel.measurements[m.key] = v;
          request();
        });
        inp.addEventListener('blur', function () {
          var v = parse(inp.value);
          if (v === null || v <= 0 || v >= 400) {
            inp.value = fmt(last);
            bad.style.display = 'none';
            return;
          }
          inp.value = fmt(v);
          if (v !== last) {
            ensureCustom();
            last = v;
            sel.measurements[m.key] = v;
            request();
          }
        });
        det.appendChild(h('div', { class: 'sk-row' }, [h('span', { text: m.name }), inp]));
        det.appendChild(bad);
      });
    }
    det.appendChild(h('div', { class: 'sk-hint', text: 'Если измените мерку, размер станет «Свои мерки».' }));
    if (startFigure) {
      var back = h('button', { type: 'button', class: 'sk-btn-reset', text: 'Вернуть типовой размер ' + startFigure });
      back.style.cssText = 'margin-top:8px;padding:6px 10px;border:1px solid #0b7a62;background:#fff;color:#0b7a62;border-radius:4px;cursor:pointer';
      back.addEventListener('click', function () { resetToFigure(); });
      det.appendChild(back);
    }
    els.measures.appendChild(det);
  }

  /* ---------- припуски на швы ---------- */
  var allowSig = null;
  function syncAllowances() {
    var list = form.allowances || [];
    var sig = JSON.stringify([form.mode, list.map(function (a) { return [a.name, a.max]; })]);
    if (sig === allowSig) return;
    allowSig = sig;
    els.allowBox.textContent = '';
    if (form.mode === 'ready') {
      var cb = h('input', { type: 'checkbox' });
      cb.checked = sel.allowance !== false;
      cb.addEventListener('change', function () { sel.allowance = cb.checked; request(); });
      els.allowBox.appendChild(h('label', { class: 'sk-check' }, [cb, h('span', { text: ' Припуски на швы' })]));
      els.allowBox.appendChild(h('div', { class: 'sk-hint', text: 'Уберите галочку, если нужны лекала по линиям шва, без припусков.' }));
      return;
    }
    if (!list.length) return;
    var det = h('details', { open: 'open' });
    det.appendChild(h('summary', { text: 'Припуски, см' }));
    list.forEach(function (a) {
      var isSeam = a.name === 'seam_allowance';
      var cur = isSeam ? sel.seam : sel.allowanceValues[a.name];
      var inp = h('input', { type: 'text', inputmode: 'decimal', placeholder: a.default !== null && a.default !== undefined ? fmt(a.default) : 'авто' });
      if (cur !== undefined && cur !== null) inp.value = fmt(cur);
      inp.addEventListener('input', function () {
        if (inp.value.trim() === '') { if (isSeam) sel.seam = 1; else delete sel.allowanceValues[a.name]; request(); return; }
        var v = parse(inp.value);
        if (v === null) return;
        v = Math.min(a.max, Math.max(0, v));
        if (isSeam) sel.seam = v; else sel.allowanceValues[a.name] = v;
        request();
      });
      inp.addEventListener('blur', function () {
        var c = isSeam ? sel.seam : sel.allowanceValues[a.name];
        if (c !== undefined) inp.value = fmt(c);
      });
      det.appendChild(h('div', { class: 'sk-row' }, [h('span', { text: a.title }), inp]));
      det.appendChild(h('div', { class: 'sk-hint', text: 'от 0 до ' + fmt(a.max) + ' см' }));
    });
    els.allowBox.appendChild(det);
  }

  /* ---------- прибавки из файла Leko: у каждой виден диапазон ---------- */
  function syncEases() {
    var list = form.easeList || [];
    var sig = JSON.stringify(list.map(function (e) { return [e.name, Math.round(e.min * 100), Math.round(e.max * 100)]; }));
    if (sig === easeSig) {
      // диапазоны и размер в лекалах обновляем на месте, поля не трогаем
      list.forEach(function (e) {
        var hint = els.easeBox.querySelector('[data-hint="' + e.name + '"]');
        if (hint) hint.textContent = easeHint(e);
      });
      return;
    }
    easeSig = sig;
    els.easeBox.textContent = '';
    if (!list.length) return;
    var det = h('details', {});
    det.appendChild(h('summary', { text: 'Прибавки, которые можно изменить' }));
    det.setAttribute('open', 'open');
    list.forEach(function (e) {
      var inp = h('input', { type: 'text', inputmode: 'decimal', placeholder: e.default !== null ? fmt(e.default) : 'авто' });
      if (sel.easeValues[e.name] !== undefined) inp.value = fmt(sel.easeValues[e.name]);
      inp.addEventListener('input', function () {
        if (inp.value.trim() === '') { delete sel.easeValues[e.name]; request(); return; }
        var v = parse(inp.value);
        if (v === null) return;
        sel.easeValues[e.name] = Math.min(e.max, Math.max(e.min, v));
        request();
      });
      inp.addEventListener('blur', function () {
        if (sel.easeValues[e.name] !== undefined) inp.value = fmt(sel.easeValues[e.name]);
      });
      det.appendChild(h('div', { class: 'sk-row' }, [h('span', { text: e.unit && e.title.slice(-e.unit.length) !== e.unit ? e.title + ', ' + e.unit : e.title }), inp]));
      det.appendChild(h('div', { class: 'sk-hint', 'data-hint': e.name, text: easeHint(e) }));
    });
    els.easeBox.appendChild(det);
  }

  /* Остальные прибавки покупатель не меняет: они зависят от размера и от прибавок выше, поэтому показываем текущие значения (пересчитываются при каждом изменении) */
  var roSig = null;
  function syncReadonlyEases() {
    var groups = form.eases || [];
    var sig = JSON.stringify(groups.map(function (g) { return [g.title, g.items.map(function (i) { return i.key; })]; }));
    if (sig !== roSig) {
      roSig = sig;
      els.roBox.textContent = '';
      groups.forEach(function (g) {
        var det = h('details', {});
        det.appendChild(h('summary', { text: g.title }));
        g.items.forEach(function (it) {
          det.appendChild(h('div', { class: 'sk-row sk-row--ro' }, [h('span', { text: it.name }), h('span', { class: 'sk-ro', 'data-ro': it.key, text: '' })]));
        });
        els.roBox.appendChild(det);
      });
    }
    groups.forEach(function (g) {
      g.items.forEach(function (it) {
        var el = els.roBox.querySelector('[data-ro="' + it.key + '"]');
        if (el) el.textContent = fmt(it.value);
      });
    });
  }

  function easeHint(e) {
    var t = 'допустимо от ' + fmt(e.min) + ' до ' + fmt(e.max) + (e.unit ? ' ' + e.unit : '');
    if (e.pattern !== null && e.pattern !== undefined) t += ' · в лекалах сейчас ' + fmt(e.pattern) + (e.unit ? ' ' + e.unit : '');
    return t;
  }

  /* ---------- опции и элементы ---------- */
  var elsSig = '';
  // Воротник подключается автоматически (решение заказчицы): выбора «без воротника / воротник» нет.
  var HIDDEN_ELEMENT_KINDS = { collar: true };
  function syncElements() {
    var visible = form.elements.filter(function (e) { return !HIDDEN_ELEMENT_KINDS[e.kind]; });
    var sig = JSON.stringify(visible.map(function (e) {
      return [e.kind, e.title, e.choices.map(function (c) { return c.id + '|' + c.name; })];
    }));
    if (sig === elsSig) {
      // список тот же — только поправляем выбранное значение, не пересоздавая список
      visible.forEach(function (e) {
        var s = els.elSel && els.elSel[e.kind];
        if (s && s.value !== e.selected) s.value = e.selected;
      });
      return;
    }
    elsSig = sig;
    els.elements.textContent = '';
    els.elSel = {};
    if (!visible.length) return;
    els.elements.appendChild(h('h3', { text: 'Модель' }));
    visible.forEach(function (e) {
      var s = h('select', {});
      e.choices.forEach(function (c) { s.appendChild(h('option', { value: c.id, text: c.name })); });
      s.value = e.selected;
      s.addEventListener('change', function () { sel.elements[e.kind] = s.value; sel.options = {}; optionsSig = ''; request(true); });
      els.elSel[e.kind] = s;
      els.elements.appendChild(h('label', { text: e.title }));
      els.elements.appendChild(s);
    });
  }

  function syncOptions() {
    // Ничего не прячем: опции, которые на текущем варианте не влияют на чертёж,
    // уходят в свёрнутый блок «Ещё варианты» — покупатель видит, что они есть.
    // Служебные опции (с пометкой «Служебная» в подсказке) покупателю не показываем.
    // Опцию с одним значением тоже не показываем: это не выбор («Волан: без волана», когда воланов нет).
    var all = (form.options || []).filter(function (o) { return !(o.hint && /^Служебная/.test(o.hint)) && !(o.values && o.values.length < 2); });
    var on = all.filter(function (o) { return o.usable !== false; });
    var offOpts = all.filter(function (o) { return o.usable === false; });
    // подпись без значения: ввод в поле не должен пересобирать блок и отбирать фокус
    var sig = JSON.stringify([on.map(optionSig), offOpts.map(optionSig)]);
    if (sig === optionsSig) { updateOptionValues(); applyDeps(); return; }
    optionsSig = sig;
    els.options.textContent = '';
    els.optCtl = {};
    if (!all.length) return;
    els.options.appendChild(h('h3', { text: 'Опции' }));
    // рисунки значений: если у выбранного элемента рисунок зависит от опции, значения выбираются по картинкам
    var picOpt = {};
    (form.elements || []).concat(form.fixedElements || []).forEach(function (e) {
      var es = (cfg.elementSketches || {})[e.kind] && cfg.elementSketches[e.kind][e.selected];
      if (es && es.variantOption && es.variants) picOpt[es.variantOption] = es.variants;
    });
    // варианты рисунка основы (горловина, форма низа…): покупатель выбирает значение по картинкам
    if (cfg.sketch && cfg.sketch.variantOption && cfg.sketch.variants) picOpt[cfg.sketch.variantOption] = cfg.sketch.variants;
    // Если модель ещё не несёт картинок значений (их не сохранили из мастерской) — строим их движком
    // тем же способом, что и в «Картинками»: покупатель видит формы горловин картинками, как в мастерской.
    Object.keys(VARIANT_OPTIONS).forEach(function (name) {
      var o = on.filter(function (x) { return x.name === name; })[0];
      if (!o) return;
      if (picOpt[name] && Object.keys(picOpt[name]).length) return;
      var key = String(cfg.model || "") + "|" + name;
      if (variantCache[key]) { picOpt[name] = variantCache[key].pics; return; }
      if (variantBusy[key]) return;
      variantBusy[key] = true;
      var v = VARIANT_OPTIONS[name];
      var url = cfg.api.replace(/preview(\/)?$/, "variants");
      fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: cfg.model, option: name, piece: v.piece, part: v.part, size: 84 })
      }).then(function (r) { return r.json(); }).then(function (j) {
        variantBusy[key] = false;
        if (!j || !j.ok) return;
        var pics = {}, pieces = {}, bands = {}, necks = {}, neckPts = {}, hemPts = {}, hemPtsBack = {};
        (j.items || []).forEach(function (it) {
          if (!it || it.ok === false || !it.svg) return;
          var label = it.label && !/^вариант \d/.test(String(it.label)) ? String(it.label) : String(it.value);
          pics[String(it.value)] = { src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(String(it.svg)), label: label };
          // контур детали (обрезан окном горловины/низа) — накладываем на скетч
          if (it.svgPiece) pieces[String(it.value)] = String(it.svgPiece);
          if (it.svgBand) bands[String(it.value)] = String(it.svgBand);
          if (it.svgNeck) necks[String(it.value)] = String(it.svgNeck);
          if (it.neckPts) neckPts[String(it.value)] = it.neckPts;
          if (it.hemPts) hemPts[String(it.value)] = it.hemPts;
          if (it.hemPtsBack) hemPtsBack[String(it.value)] = it.hemPtsBack;
        });
        if (!Object.keys(pics).length) return;
        var bbox = (j.items || []).filter(function (it) { return it && it.bbox; }).map(function (it) { return it.bbox; })[0] || null;
        variantCache[key] = { pics: pics, pieces: pieces, bands: bands, necks: necks, neckPts: neckPts, hemPts: hemPts, hemPtsBack: hemPtsBack, bbox: bbox };
        optionsSig = ""; // перерисовать блок опций уже с картинками
        syncOptions();
        if (typeof syncGallery === "function") syncGallery(); // и скетч — уже с линией горловины
      }).catch(function () { variantBusy[key] = false; });
    });

    function addGroup(title, items, open, note) {
      var det = h('details', { class: 'sk-optgrp' });
      if (open) det.setAttribute('open', 'open');
      var sum = h('summary', {});
      sum.appendChild(h('span', { class: 'sk-optgrp__name', text: title }));
      sum.appendChild(h('span', { class: 'sk-optgrp__count', text: String(items.length) }));
      det.appendChild(sum);
      if (note) det.appendChild(h('div', { class: 'sk-optgrp__note', text: note }));
      var body = h('div', { class: 'sk-optgrp__body' });
      items.forEach(function (o) { body.appendChild(optionRow(o, picOpt)); });
      det.appendChild(body);
      els.options.appendChild(det);
    }

    var used = {};
    OPTION_GROUPS.forEach(function (g) {
      var items = [];
      g.names.forEach(function (n) { on.forEach(function (o) { if (o.name === n) items.push(o); }); });
      if (!items.length) return;
      items.forEach(function (o) { used[o.name] = true; });
      addGroup(g.title, items, true);
    });
    var rest = on.filter(function (o) { return !used[o.name]; });
    if (rest.length) addGroup('Другие настройки', rest, true);
    if (offOpts.length) {
      addGroup('Ещё варианты — сейчас не влияют на чертёж', offOpts, false,
        'Эти параметры есть в лекалах, но при текущих настройках ничего не меняют. Выбрать значение можно — на чертеже это не отразится.');
    }
    updateOptionValues();
    applyDeps();
  }

  // Связи опций: для выбранного значения родителя оставляем только разрешённые значения зависимой опции
  function selectedOptionValue(name) {
    var v = sel.options ? sel.options[name] : undefined;
    if (v === undefined || v === null) {
      var o = (form ? form.options || [] : []).filter(function (x) { return x.name === name; })[0];
      v = o ? o.value : undefined;
    }
    return v === undefined || v === null ? null : String(v);
  }
  function applyDeps() {
    var deps = cfg.deps || {};
    Object.keys(deps).forEach(function (parent) {
      var pv = selectedOptionValue(parent);
      if (pv === null) return;
      var byVal = deps[parent] && deps[parent][pv];
      if (!byVal) return;
      Object.keys(byVal).forEach(function (child) {
        var allowed = (byVal[child] || []).map(String);
        if (!allowed.length) return;
        var s = document.getElementById('sk-opt-' + child);
        if (!s) return;
        var cur = selectedOptionValue(child);
        Array.prototype.forEach.call(s.options, function (o) {
          var ok = allowed.indexOf(String(o.value)) >= 0;
          o.hidden = !ok;
          o.disabled = !ok;
        });
        if (cur !== null && allowed.indexOf(cur) < 0) {
          var present = allowed.filter(function (v) { return Array.prototype.some.call(s.options, function (o) { return String(o.value) === v; }); });
          if (present.length) { s.value = present[0]; sel.options[child] = Number(present[0]); }
        }
      });
    });
  }

  // Одна опция: подпись, пояснение, поле и (если нужно) пометка «не влияет»
  function optionRow(o, picOpt) {
    var row = h('div', { class: 'sk-opt' + (o.usable === false ? ' sk-opt--off' : '') });
    var head = h('div', { class: 'sk-opt__head' });
    var labelEl = h('label', { class: 'sk-opt__label', text: o.title });
    head.appendChild(labelEl);
    if (o.usable === false) head.appendChild(h('span', { class: 'sk-opt__badge', text: 'не влияет' }));
    if (VARIANT_OPTIONS[o.name] && o.values) {
      var pics = h('button', { type: 'button', class: 'sk-opt__pics', text: 'Картинками', title: 'Выбрать вариант по картинкам' });
      pics.addEventListener('click', function () { openVariantPicker(o); });
      head.appendChild(pics);
    }
    row.appendChild(head);
    var desc = OPTION_HINTS[o.name];
    if (desc) row.appendChild(h('div', { class: 'sk-opt__desc', text: desc }));

    if (picOpt && picOpt[o.name]) {
      var vars = picOpt[o.name], pics = h('div', { class: 'sk-pics' }), btns = {};
      Object.keys(vars).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (k) {
        var active = String(o.value) === k;
        var label = valueLabel({ value: k, label: k });
        (o.values || []).forEach(function (v) { if (String(v.value) === k) label = valueLabel(v); });
        var b = h('button', { type: 'button', class: 'sk-pic', title: label, 'aria-label': label, 'aria-pressed': active ? 'true' : 'false' });
        var im = h('img', { src: vars[k].src, alt: label, class: 'sk-pic__img' });
        b.appendChild(im);
        // подпись под картинкой — только если это человеческое название, а не «вариант 109»
        if (!/^вариант \d/.test(label)) b.appendChild(h('span', { text: label }));
        b.addEventListener('click', function () { pendingPrev = JSON.parse(JSON.stringify(sel)); sel.options[o.name] = Number(k); request(true); });
        pics.appendChild(b);
        btns[k] = b;
      });
      els.optCtl[o.name] = { kind: 'pics', btns: btns };
      row.appendChild(pics);
    } else if (o.values) {
      var s = h('select', { class: 'sk-opt__select', id: 'sk-opt-' + o.name });
      var vals = visibleValues(o.values);
      if (!vals.some(function (v) { return String(v.value) === String(o.value); })) vals = o.values;
      vals.forEach(function (v) { s.appendChild(h('option', { value: String(v.value), text: valueLabel(v) })); });
      s.value = String(o.value);
      labelEl.htmlFor = s.id;
      s.addEventListener('change', function () {
        pendingPrev = JSON.parse(JSON.stringify(sel));
        sel.options[o.name] = Number(s.value);
        applyDeps();
        request(true);
      });
      els.optCtl[o.name] = { kind: 'select', el: s };
      row.appendChild(s);
    } else {
      var inp = h('input', { type: 'text', inputmode: 'decimal', class: 'sk-opt__input', id: 'sk-opt-' + o.name, value: fmt(o.value) });
      labelEl.htmlFor = inp.id;
      inp.addEventListener('input', function () {
        var v = parse(inp.value);
        if (v === null) return;
        if (!pendingPrev) pendingPrev = JSON.parse(JSON.stringify(sel));
        sel.options[o.name] = v;
        request();
      });
      inp.addEventListener('blur', function () {
        var cur = (form.options || []).filter(function (x) { return x.name === o.name; })[0];
        if (cur && cur.value !== undefined && cur.value !== null) inp.value = fmt(cur.value);
      });
      els.optCtl[o.name] = { kind: 'input', el: inp };
      row.appendChild(inp);
      if (o.hint) row.appendChild(h('div', { class: 'sk-hint', text: o.hint }));
    }
    return row;
  }

  /* ---------- выбор значения по картинкам (горловины, форма низа) ---------- */
  function openVariantPicker(o) {
    var v = VARIANT_OPTIONS[o.name];
    if (!v) return;
    var box = h('div', { class: 'sk-vars', role: 'dialog', 'aria-label': o.title });
    var head = h('div', { class: 'sk-vars__head' });
    head.appendChild(h('div', { class: 'sk-vars__title', text: o.title }));
    var close = h('button', { type: 'button', class: 'sk-vars__close', text: 'Закрыть ✕' });
    head.appendChild(close);
    var msg = h('div', { class: 'sk-vars__msg', text: 'Строю картинки… Первый раз это может занять до полуминуты.' });
    var grid = h('div', { class: 'sk-vars__grid' });
    box.appendChild(head);
    box.appendChild(msg);
    box.appendChild(grid);
    document.body.appendChild(box);
    document.body.classList.add('sk-fs-open');
    function done() {
      box.parentNode && box.parentNode.removeChild(box);
      document.body.classList.remove('sk-fs-open');
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') done(); }
    close.addEventListener('click', done);
    document.addEventListener('keydown', onKey);
    var url = cfg.api.replace(/preview(\/)?$/, 'variants');
    fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, option: o.name, piece: v.piece, part: v.part, size: 84 })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) { msg.textContent = 'Не удалось построить картинки. Попробуйте позже.'; return; }
      msg.style.display = 'none';
      var all = visibleValues((j.items || []).map(function (it) { return { value: it.value, label: it.label, it: it }; })).map(function (x) { return x.it; });
      var items = all.filter(function (it) { return it.ok !== false; });
      var skipped = all.length - items.length;
      if (skipped) box.insertBefore(h('div', { class: 'sk-vars__note', text: 'Ещё ' + skipped + ' вариант(ов) не строятся и здесь не показаны. В списке они остаются.' }), grid);
      items.forEach(function (it) {
        var cur = String(it.value) === String(o.value);
        var b = h('button', { type: 'button', class: 'sk-vars__item' + (cur ? ' is-current' : ''), title: it.label });
        b.innerHTML = it.svg;
        // Номера вариантов покупателю не показываем — подписи только у названных форм
        var lab = it.label && !/^вариант \d/.test(String(it.label)) && !/^\d+$/.test(String(it.label).trim()) ? it.label : '';
        if (lab) b.appendChild(h('span', { class: 'sk-vars__label', text: lab }));
        b.addEventListener('click', function () {
          pendingPrev = JSON.parse(JSON.stringify(sel));
          sel.options[o.name] = Number(it.value);
          request(true);
          done();
        });
        grid.appendChild(b);
      });
    }).catch(function () {
      msg.textContent = 'Нет связи с сервером чертежей. Попробуйте позже.';
    });
  }

  // Обновляет значения уже нарисованных опций, не трогая поле, в котором сейчас курсор.
  // Поля не блокируем: даже если сейчас опция ни на что не влияет, покупатель может её выбрать.
  function updateOptionValues() {
    (form.options || []).forEach(function (o) {
      var c = els.optCtl && els.optCtl[o.name];
      if (!c) return;
      if (c.kind === 'select') {
        c.el.title = o.usable === false ? 'на этот вариант сейчас не влияет' : '';
        if (document.activeElement !== c.el && String(c.el.value) !== String(o.value)) c.el.value = String(o.value);
        return;
      }
      if (c.kind === 'input') {
        c.el.title = o.usable === false ? 'на этот вариант сейчас не влияет' : '';
        if (document.activeElement !== c.el) {
          var t = fmt(o.value);
          if (c.el.value !== t) c.el.value = t;
        }
        return;
      }
      Object.keys(c.btns).forEach(function (k) {
        var isOn = String(o.value) === k;
        c.btns[k].setAttribute('aria-pressed', isOn ? 'true' : 'false');
        c.btns[k].classList.toggle('is-active', isOn);
      });
    });
  }

  /* ---------- широкая раскладка: чертёж слева, форма справа ----------
     Тема сайта держит содержимое товара в узкой колонке со смещением. Растягиваем блок конфигуратора
     до ширины окна (не больше 1100 px) и центрируем по окну, чтобы слева не оставалось пустое место. */
  /* Прилипание с учётом верхних панелей: у администратора сверху фиксированные полосы
     (панель Drupal и полоса Gin с вкладкой «Редактировать»), и без поправки верх чертежа уходит под них.
     Считаем низ самой нижней из верхних полос. */
  var stickyTopSet = -1;
  function updateStickyTop() {
    var bottom = 0;
    var bars = document.querySelectorAll('.gin-secondary-toolbar, #toolbar-administration, #toolbar-bar');
    Array.prototype.forEach.call(bars, function (bar) {
      var cs = getComputedStyle(bar), r = bar.getBoundingClientRect();
      if (cs.position !== 'fixed' || r.height <= 0 || r.height > 200) return;
      if (r.width < window.innerWidth * 0.8) return; // вертикальная панель слева — не верхняя
      if (r.top > 4) return; // полоса не прижата к верху
      if (r.bottom > bottom) bottom = r.bottom;
    });
    var v = 12 + Math.round(bottom);
    if (v !== stickyTopSet) { stickyTopSet = v; wideEl.style.setProperty('--sk-sticky-top', v + 'px'); }
  }
  window.addEventListener('scroll', updateStickyTop, { passive: true });

  function widen() {
    updateStickyTop();
    wideEl.style.width = ''; wideEl.style.marginLeft = '';
    var vw = document.documentElement.clientWidth;
    if (vw < 900) return;
    var target = Math.min(1200, vw - 48);
    var r = wideEl.getBoundingClientRect();
    if (target <= r.width + 8) return;
    wideEl.style.width = target + 'px';
    wideEl.style.marginLeft = ((vw - target) / 2 - r.left) + 'px';
  }
  window.addEventListener('resize', widen);
  setTimeout(widen, 0);
  setTimeout(widen, 600);

  run();
})(window.drupalSettings);

