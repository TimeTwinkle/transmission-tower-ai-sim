/* drawing.js — 图纸像素测量（移植自 web-v05/src/services/drawing.ts，无构建、零依赖）
 *
 * 做三件事：
 *   1) 从 PDF 页栅格 / 图片里分割「塔身（黄）+ 横担（绿）」色块；
 *   2) 只认「单个高瘦、收分明显」的黄色连通域（正投影侧视图），透视图/普通截图自然排除；
 *   3) 用已知塔高（纵向）/底宽（横向）分轴锚定成毫米，输出像素与毫米两套值。
 *
 * 口径（2026-12-06 与主线 towerGen 对齐）：
 *   横担悬挑 = (挂点中心距 − 顶宽) / 2，即从顶面边缘到挂点；不再使用「塔身表面」口径。
 *   设计台 cArm 是「横担总长 = 挂点距 − 顶宽」，采用时由 armSpan − top 得到。
 *
 * 导出：window.TowerDrawing（浏览器）/ module.exports（Node 纯函数测试）
 */
(function (global) {
  'use strict';
  var VERSION = '2026-12-06.1';

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图纸页加载失败')); };
      img.src = url;
    });
  }

  function imageToData(img, maxW) {
    maxW = maxW || 900;
    var scale = Math.min(1, maxW / img.naturalWidth);
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    var data = ctx.getImageData(0, 0, w, h);
    var dataUrl = cv.toDataURL('image/jpeg', 0.82);
    cv.width = 0; cv.height = 0;
    return { data: data, scale: scale, dataUrl: dataUrl };
  }

  function isYellow(r, g, b) {
    return r > 135 && g > 135 && b < 115 && Math.abs(r - g) < 80 && r + g > 2.4 * b;
  }
  function isGreen(r, g, b) {
    return g > 95 && g > r * 1.18 && g > b * 1.12 && r < 170;
  }

  /** 单页测量：data 为 ImageData 或 {width,height,data}；测不出返回 null */
  function analyzePage(data, page, anchorHeightMm, anchorBaseMm) {
    anchorHeightMm = anchorHeightMm || null;
    anchorBaseMm = anchorBaseMm || null;
    var W = data.width, H = data.height, px = data.data;
    var mask = new Uint8Array(W * H);
    var y, x, i, row;
    for (y = 0; y < H; y += 1) {
      row = y * W * 4;
      for (x = 0; x < W; x += 1) {
        i = row + x * 4;
        if (isYellow(px[i], px[i + 1], px[i + 2])) mask[y * W + x] = 1;
      }
    }

    /* 连通域标记（4 邻域） */
    var seen = new Uint8Array(W * H);
    var stack = new Int32Array(W * H);
    var comps = [];
    for (var sy = 0; sy < H; sy += 1) {
      for (var sx = 0; sx < W; sx += 1) {
        var idx0 = sy * W + sx;
        if (!mask[idx0] || seen[idx0]) continue;
        var sp = 0;
        stack[sp++] = idx0;
        seen[idx0] = 1;
        var c = { count: 0, x0: W, y0: H, x1: -1, y1: -1, rowMin: new Map(), rowMax: new Map() };
        while (sp > 0) {
          var idx = stack[--sp];
          var yy = (idx / W) | 0;
          var xx = idx - yy * W;
          c.count += 1;
          if (xx < c.x0) c.x0 = xx;
          if (xx > c.x1) c.x1 = xx;
          if (yy < c.y0) c.y0 = yy;
          if (yy > c.y1) c.y1 = yy;
          var mn = c.rowMin.get(yy);
          if (mn === undefined || xx < mn) c.rowMin.set(yy, xx);
          var mx = c.rowMax.get(yy);
          if (mx === undefined || xx > mx) c.rowMax.set(yy, xx);
          if (xx > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
          if (xx < W - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
          if (yy > 0 && mask[idx - W] && !seen[idx - W]) { seen[idx - W] = 1; stack[sp++] = idx - W; }
          if (yy < H - 1 && mask[idx + W] && !seen[idx + W]) { seen[idx + W] = 1; stack[sp++] = idx + W; }
        }
        comps.push(c);
      }
    }

    var tall = comps.filter(function (cc) {
      var w = cc.x1 - cc.x0 + 1;
      var h = cc.y1 - cc.y0 + 1;
      return cc.count >= 800 && h / Math.max(w, 1) >= 2;
    }).sort(function (a, b) { return b.count - a.count; })[0];
    if (!tall) return null;

    var heightPx = tall.y1 - tall.y0 + 1;
    var band = Math.max(2, Math.round(heightPx * 0.03));
    function widthAt(from, to) {
      var m = 0;
      for (var yy = Math.max(tall.y0, from); yy <= Math.min(tall.y1, to); yy += 1) {
        var a = tall.rowMin.get(yy);
        var b = tall.rowMax.get(yy);
        if (a !== undefined && b !== undefined) m = Math.max(m, b - a + 1);
      }
      return m;
    }
    var basePx = widthAt(tall.y1 - band, tall.y1);
    var topPx = widthAt(tall.y0, tall.y0 + band);
    if (!basePx || !topPx) return null;
    if (basePx / topPx < 1.8) return null;

    var tw = tall.x1 - tall.x0 + 1;
    var xLo = Math.max(0, tall.x0 - tw);
    var xHi = Math.min(W - 1, tall.x1 + tw);
    var gCount = 0, gx0 = W, gx1 = -1, gy0 = H, gy1 = -1;
    for (var gy = tall.y0; gy <= tall.y1; gy += 1) {
      row = gy * W * 4;
      for (var gx = xLo; gx <= xHi; gx += 1) {
        i = row + gx * 4;
        if (isGreen(px[i], px[i + 1], px[i + 2])) {
          gCount += 1;
          if (gx < gx0) gx0 = gx;
          if (gx > gx1) gx1 = gx;
          if (gy < gy0) gy0 = gy;
          if (gy > gy1) gy1 = gy;
        }
      }
    }
    var hasGreen = gCount > 100 && gx1 > gx0;
    var armSpanPx = hasGreen ? gx1 - gx0 + 1 : 0;
    var armZPx = hasGreen ? tall.y1 - gy1 : 0;

    var ratios = {
      taper: 0,
      topOverBase: Number((topPx / basePx).toFixed(4)),
      armSpanOverBase: basePx > 0 ? Number((armSpanPx / basePx).toFixed(4)) : 0,
      armZOverHeight: Number((armZPx / heightPx).toFixed(4)),
    };

    var anchor = anchorHeightMm ? 'extracted' : 'none';
    var ky = anchorHeightMm ? anchorHeightMm / heightPx : 0;
    var kx = anchorBaseMm ? anchorBaseMm / basePx : ky;
    var mm = anchorHeightMm ? {
      height: Math.round(heightPx * ky),
      base: Math.round(basePx * kx),
      top: Math.round(topPx * kx),
      armSpan: Math.round(armSpanPx * kx),
      armZ: Math.round(armZPx * ky),
    } : null;
    if (mm) ratios.taper = Number(((mm.base - mm.top) / (2 * mm.height)).toFixed(4));

    return {
      page: page,
      score: Math.round(tall.count * (basePx / topPx)),
      pxW: W,
      pxH: H,
      px: { height: heightPx, base: basePx, top: topPx, armSpan: armSpanPx, armZ: armZPx },
      mm: mm,
      ratios: ratios,
      boxes: {
        yellow: { x0: tall.x0, y0: tall.y0, x1: tall.x1, y1: tall.y1 },
        green: hasGreen ? { x0: gx0, y0: gy0, x1: gx1, y1: gy1 } : null,
      },
      anchor: anchor,
      anchorHeightMm: anchorHeightMm,
      anchorBaseMm: anchorBaseMm,
      scaleXY: (kx && ky) ? { kx: kx, ky: ky, mismatch: Number(Math.abs(kx / ky - 1).toFixed(4)) } : null,
    };
  }

  /** 多页图片里挑正投影结构图页（url 列表） */
  function findDrawingPage(pages, anchorHeightMm, anchorBaseMm) {
    var all = [];
    var best = null, bestUrl = '';
    return pages.reduce(function (chain, p) {
      return chain.then(function () {
        return loadImage(p.url).then(function (img) {
          var d = imageToData(img);
          var m = analyzePage(d.data, p.no, anchorHeightMm, anchorBaseMm);
          all.push({ page: p.no, score: m ? m.score : 0, ok: !!m });
          if (m && (!best || m.score > best.score)) { best = m; bestUrl = p.url; }
        });
      });
    }, Promise.resolve()).then(function () {
      return best ? { best: best, preview: bestUrl, all: all } : null;
    });
  }

  /* ---------- pdf.js 懒加载（与 understand.js 共用同一 Promise / worker 配置） ---------- */
  function loadPdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    if (global.__pdfJsPromise) return global.__pdfJsPromise;
    global.__pdfJsPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = global.__PDF_JS_SRC__ || './pdf.min.js';
      s.onload = function () {
        try { global.pdfjsLib.GlobalWorkerOptions.workerSrc = global.__PDF_WORKER_SRC__ || './pdf.worker.min.js'; } catch (e) { }
        if (global.pdfjsLib) resolve(global.pdfjsLib);
        else reject(new Error('pdf.js 加载后未就绪'));
      };
      s.onerror = function () { reject(new Error('pdf.js 加载失败（本地 pdf.min.js 缺失）')); };
      document.head.appendChild(s);
    });
    return global.__pdfJsPromise;
  }

  /** PDF → 逐页栅格 → 测量；返回 {best,preview,all,pages} */
  function measurePdf(arrayBuffer, opts) {
    opts = opts || {};
    var maxPages = opts.maxPages || 20;
    var scale = opts.scale || 1.4;
    return loadPdfJs().then(function (lib) {
      return lib.getDocument({ data: new Uint8Array(arrayBuffer), useSystemFonts: true }).promise;
    }).then(function (pdf) {
      var n = Math.min(pdf.numPages || 1, maxPages);
      var all = [], best = null, bestPreview = null;
      var chain = Promise.resolve();
      for (var pi = 1; pi <= n; pi += 1) {
        (function (pno) {
          chain = chain.then(function () {
            return pdf.getPage(pno).then(function (page) {
              var vp = page.getViewport({ scale: scale });
              var cv = document.createElement('canvas');
              cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
              var ctx = cv.getContext('2d');
              return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                var data = ctx.getImageData(0, 0, cv.width, cv.height);
                var m = analyzePage(data, pno, opts.anchorHeightMm || null, opts.anchorBaseMm || null);
                all.push({ page: pno, score: m ? m.score : 0, ok: !!m });
                if (m && (!best || m.score > best.score)) {
                  best = m;
                  bestPreview = cv.toDataURL('image/jpeg', 0.82);
                }
                cv.width = 0; cv.height = 0;
              });
            });
          });
        })(pi);
      }
      return chain.then(function () {
        return best ? { best: best, preview: bestPreview, all: all, pages: n } : null;
      });
    });
  }

  /** 单张图片 → 测量 */
  function measureImageFile(file, opts) {
    opts = opts || {};
    var url = URL.createObjectURL(file);
    return loadImage(url).then(function (img) {
      var d = imageToData(img);
      var m = analyzePage(d.data, 1, opts.anchorHeightMm || null, opts.anchorBaseMm || null);
      return m ? { best: m, preview: d.dataUrl, all: [{ page: 1, score: m.score, ok: true }], pages: 1 } : null;
    }).finally(function () { URL.revokeObjectURL(url); });
  }

  function measureFile(file, opts) {
    var isPdf = /pdf/i.test(file.type || '') || /\.pdf$/i.test(file.name || '');
    if (isPdf) return file.arrayBuffer().then(function (ab) { return measurePdf(ab, opts); });
    return measureImageFile(file, opts);
  }

  /**
   * 图纸实测 → 设计建议（统一 towerGen 顶面边缘口径）
   * @param {object} measure analyzePage 结果
   * @param {object} printed 现有/标注参数 {taper_ratio, arm_overhang_mm}
   */
  function suggest(measure, printed) {
    if (!measure || !measure.mm) return null;
    var mm = measure.mm;
    if (!mm.base || !mm.top || !mm.armSpan || !mm.height) return null;
    var taper = Number(((mm.base - mm.top) / (2 * mm.height)).toFixed(4));
    var overhang = Math.round((mm.armSpan - mm.top) / 2); /* 顶面边缘口径 */
    if (taper <= 0 || overhang <= 0 || overhang > mm.height / 2) return null;

    printed = printed || {};
    var printedTaper = printed.taper_ratio != null ? Number(printed.taper_ratio) : null;
    var printedOverhang = printed.arm_overhang_mm != null ? Number(printed.arm_overhang_mm) : null;
    function near(a, b) { return b != null && Math.abs(a - b) / Math.max(Math.abs(b), 1e-6) <= 0.05; }
    var useTaper = near(taper, printedTaper) ? printedTaper : taper;
    var useOverhang = near(overhang, printedOverhang) ? printedOverhang : overhang;
    var devT = printedTaper ? (Math.abs(taper - printedTaper) / printedTaper * 100).toFixed(1) : null;
    var devO = printedOverhang ? (Math.abs(overhang - printedOverhang) / printedOverhang * 100).toFixed(1) : null;
    var levels = mm.armZ > 0 && mm.height > mm.armZ ? Math.round(mm.height / (mm.height - mm.armZ)) : null;
    /* 采用值优先（与标注 5% 内用标注），cArm 按采用的悬挑反算，避免测量框误差带进模型 */
    var uiCarm = Math.round(2 * useOverhang);
    var armTotal = Math.round(2 * useOverhang + mm.top);

    return {
      taper_ratio: Number(useTaper.toFixed(4)),
      arm_overhang_mm: Math.round(useOverhang),
      arm_total_mm: armTotal,          /* 挂点中心距（tip-to-tip） */
      ui_carm_mm: uiCarm,              /* 设计台 cArm：横担总长 = 2 × 悬挑 */
      levels: levels,
      note:
        '图纸实测 收分 ' + taper + ' / 悬挑 ' + overhang + 'mm' +
        (printedTaper && printedOverhang
          ? '，与标注偏差 ' + devT + '% / ' + devO + '%（赛题图为示意图，非等比例）→ 按标注 ' + printedTaper + ' / ' + printedOverhang + ' 采用'
          : '（无文字标注可核对，直接采用实测值）'),
    };
  }

  /** 把测量框叠加到预览画布 */
  function drawOverlay(canvas, previewUrl, measure, maxW) {
    maxW = maxW || 460;
    var img = new Image();
    img.onload = function () {
      var scale = Math.min(1, maxW / img.naturalWidth);
      var w = Math.round(img.naturalWidth * scale);
      var h = Math.round(img.naturalHeight * scale);
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      var k = w / measure.pxW;
      function box(b, color) {
        if (!b) return;
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.strokeRect(b.x0 * k, b.y0 * k, (b.x1 - b.x0) * k, (b.y1 - b.y0) * k);
      }
      box(measure.boxes.yellow, '#22c55e');
      box(measure.boxes.green, '#f59e0b');
    };
    img.src = previewUrl;
  }

  var API = {
    VERSION: VERSION,
    analyzePage: analyzePage, findDrawingPage: findDrawingPage,
    measurePdf: measurePdf, measureImageFile: measureImageFile, measureFile: measureFile,
    suggest: suggest, drawOverlay: drawOverlay, imageToData: imageToData,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.TowerDrawing = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
