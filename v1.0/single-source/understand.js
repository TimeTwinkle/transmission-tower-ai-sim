/* =====================================================================
 * single-source/understand.js — 计算书理解层（基于参考包 understand.js 整层移植 + 参数调优）
 * ---------------------------------------------------------------------
 * 在参考包（V4 交付包 pub/understand.js，1213 行）基础上裁剪与调参，
 * 不另起炉灶——链路完全一致：
 *   前端素材采集（pdf.js 逐页渲染 + DOCX 内嵌图）→ 图文多模态 LLM →
 *   结构化 {model, design_init, material, evidence, unresolved, boundary} →
 *   面板渲染（SVG 轴测 + 节点/杆件表 + 证据）→ 画布 loadExternal
 *
 * 与参考包的差异（仅参数与宿主适配，不改链路）：
 *   ① 页优先级 PRIO 表 → 按文字层关键词动态打分（参考包写死某文档页码）
 *   ② maxPages 12→20（图上截 12 张不变）；JPEG 0.8/0.85→0.75/0.8（省上传体积更快）
 *   ③ 后端不绑 tower-understand：拦截器/URL 映射不做（本页双端路由在
 *      supabase-adapter.js / server/index.js 里）；tower-understand 专属面板
 *      （blueprint/views/mechanics/pipeline/trace/stages 回放）不搬——后端无这些字段
 *   ④ bars 契约兼容 n1/n2/section_id（tower-extract 契约）与 a/b/group（旧契约）
 *   ⑤ 面板 #tuPanel 自动建（内联样式，宿主零前置）；autoLoad 可关（页面已灌画布时）
 *
 * 导出 window.TU = { readPdf, imagesFromDocx, textsFromDocx, collectVisionMaterial,
 *                    modelSVG, nodeTable, barTable, show, showPending, showError,
 *                    esc, VERSION }
 * 依赖：同级 pdf.min.js / pdf.worker.min.js（懒加载）。
 * ===================================================================== */
(function (global) {
  'use strict';

  var VERSION = '2026-12-04.2';   /* 在参考包 2026-11-28 版基础上调参 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtNum(v) {
    var n = Number(v);
    return Number.isFinite(n) ? (Math.round(n * 100) / 100) : String(v == null ? '' : v);
  }

  /* ---------- pdf.js 懒加载（同级 pdf.min.js / pdf.worker.min.js） ---------- */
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

  function canvasToImage(cv, label, page, grain, quality) {
    var url = cv.toDataURL('image/jpeg', quality || 0.75);
    return { label: label, page: page, grain: grain, mime: 'image/jpeg', base64: url.split(',')[1] };
  }

  /* ---------- 页优先级：关键词动态打分（替换参考包写死的 PRIO 页码表） ----------
   * 命中越多的页越优先（结构图/表格/标注密集页排前），同分按页码、整页优先。 */
  var PAGE_KEYWORDS = [
    [/图\d*[:：（(]|结构示意图|轴测|三视图|布置图/i, 3],
    [/节点.*坐标|坐标.*表|杆件.*表|连接表|逐杆/i, 3],
    [/表\d*[:：（(]|材料.*表|规格/i, 2],
    [/尺寸|标注|截面/i, 2],
    [/材料|弹性|密度|强度/i, 2],
    [/荷载|工况|风载|导线/i, 1],
    [/塔高|收分|横担|柱脚/i, 1],
  ];
  function pageScore(pno, txt) {
    var s = 0;
    PAGE_KEYWORDS.forEach(function (k) { s += (txt.match(k[0]) || []).length * k[1]; });
    /* 封面/目录降权（第 1-2 页无关键词命中自然排后，无需硬编码） */
    return s;
  }

  /* ---------- PDF 切分：逐页「整页 + 局部放大」两档粒度 ---------- */
  function readPdf(arrayBuffer, opts) {
    opts = opts || {};
    var maxPages = opts.maxPages || 20;         /* 调优：12→20，覆盖长计算书（图上仍截 12 张） */
    var scaleFull = opts.scaleFull || 1.15;
    var scaleCrop = opts.scaleCrop || 2.1;
    return loadPdfJs().then(function (lib) {
      return lib.getDocument({ data: new Uint8Array(arrayBuffer), useSystemFonts: true }).promise;
    }).then(function (pdf) {
      var n = Math.min(pdf.numPages || 1, maxPages);
      var chain = Promise.resolve([]), textParts = [], pageMeta = [], pageTexts = {};
      for (var pi = 1; pi <= n; pi++) {
        (function (pno) {
          chain = chain.then(function (acc) {
            return pdf.getPage(pno).then(function (page) {
              return page.getTextContent().then(function (tc) {
                var lines = [], lastY = null, cur = '';
                (tc.items || []).forEach(function (it) {
                  var y = it.transform ? it.transform[5] : 0;
                  if (lastY !== null && Math.abs(y - lastY) > 3) { if (cur.trim()) lines.push(cur.trim()); cur = ''; }
                  cur += (it.str || ''); lastY = y;
                });
                if (cur.trim()) lines.push(cur.trim());
                var ptxt = lines.join('\n');
                textParts.push('===== 第 ' + pno + ' 页文字层 =====\n' + ptxt);
                pageTexts[pno] = ptxt;
                pageMeta.push({ page: pno, chars: ptxt.length });
                return page;
              });
            }).then(function (page) {
              var vp = page.getViewport({ scale: scaleFull });
              var cv = document.createElement('canvas');
              cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
              return page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function () {
                acc.push(canvasToImage(cv, '第' + pno + '页·整页', pno, 'full', 0.75));   /* 调优：0.8→0.75 */
                return { page: page, acc: acc };
              });
            }).then(function (o) {
              var page = o.page, acc = o.acc;
              var v0 = page.getViewport({ scale: 1 });
              var crops = [
                { name: '上部构造', x0: 0.05, y0: 0.02, w: 0.9, h: 0.48 },
                { name: '下部/表格', x0: 0.05, y0: 0.48, w: 0.9, h: 0.48 },
              ];
              return crops.reduce(function (ch, c) {
                return ch.then(function () {
                  var cw = Math.round(v0.width * c.w * scaleCrop), chh = Math.round(v0.height * c.h * scaleCrop);
                  var cv = document.createElement('canvas'); cv.width = cw; cv.height = chh;
                  var ctx = cv.getContext('2d');
                  var vp = page.getViewport({ scale: scaleCrop, offsetX: -v0.width * c.x0 * scaleCrop, offsetY: -v0.height * c.y0 * scaleCrop });
                  return page.render({ canvasContext: ctx, viewport: vp, canvas: cv }).promise.then(function () {
                    acc.push(canvasToImage(cv, '第' + pno + '页·' + c.name + '×2', pno, 'crop', 0.8));   /* 调优：0.85→0.8，保标注清晰度同时压体积 */
                  }).catch(function () { });
                });
              }, Promise.resolve()).then(function () { return acc; });
            });
          });
        })(pi);
      }
      return chain.then(function (images) {
        /* 动态打分排序（替代参考包写死 PRIO）：高分页在前，同分按页码，整页优先于局部 */
        images.forEach(function (im) { im._score = pageScore(im.page, pageTexts[im.page] || ''); });
        images.sort(function (a, b) {
          if (a._score !== b._score) return b._score - a._score;
          if (a.page !== b.page) return a.page - b.page;
          return (a.grain === 'full' ? -1 : 1) - (b.grain === 'full' ? -1 : 1);
        });
        images = images.slice(0, 12);   /* 图上限 12（后端 LLM 再限 6） */
        images.forEach(function (im) { delete im._score; });
        return { text: textParts.join('\n\n'), images: images, pages: n, total_pages: pdf.numPages, page_meta: pageMeta };
      });
    });
  }

  /* ---------- DOCX(ZIP)：内嵌图 + 正文（纯前端，不丢图） ---------- */
  function zipEntries(arrayBuffer, prefix) {
    if (typeof DecompressionStream === 'undefined') return null;
    var u8 = new Uint8Array(arrayBuffer), dv = new DataView(u8.buffer), eocd = -1;
    for (var i = u8.length - 22; i >= 0 && i > u8.length - 22 - 65557; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    var n = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true);
    var out = [];
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      var fnLen = dv.getUint16(p + 28, true), exLen = dv.getUint16(p + 30, true), cmLen = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + fnLen));
      if (name.indexOf(prefix) === 0) {
        var lfn = dv.getUint16(lho + 26, true), lex = dv.getUint16(lho + 28, true);
        var ds = lho + 30 + lfn + lex;
        out.push({ name: name, method: method, csize: csize, data: u8.subarray(ds, ds + csize) });
      }
      p += 46 + fnLen + exLen + cmLen;
    }
    return out;
  }
  function inflator(entry) {
    if (entry.method === 0) return Promise.resolve(new Uint8Array(entry.data));
    var st = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(st).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }
  function toB64(bytes) {
    var s = '';
    for (var q = 0; q < bytes.length; q += 8192) s += String.fromCharCode.apply(null, bytes.subarray(q, q + 8192));
    return btoa(s);
  }
  function imagesFromDocx(arrayBuffer) {
    try {
      var entries = zipEntries(arrayBuffer, 'word/media/');
      if (!entries) return Promise.resolve([]);
      var jobs = entries.filter(function (e) {
        return /\.(png|jpe?g|webp|gif|bmp)$/i.test(e.name) && e.csize > 100 && e.csize < 4 * 1024 * 1024;
      });
      var mimeOf = function (name) {
        return /\.jpe?g$/i.test(name) ? 'image/jpeg' : (/\.webp$/i.test(name) ? 'image/webp' : (/\.gif$/i.test(name) ? 'image/gif' : 'image/png'));
      };
      return Promise.all(jobs.slice(0, 8).map(function (e) {
        return inflator(e).then(function (bytes) {
          return { label: e.name, mime: mimeOf(e.name), base64: toB64(bytes) };
        }).catch(function () { return null; });
      })).then(function (arr) { return arr.filter(Boolean); });
    } catch (e) { return Promise.resolve([]); }
  }
  function textsFromDocx(arrayBuffer) {
    try {
      var entries = zipEntries(arrayBuffer, 'word/document.xml');
      if (!entries || !entries.length) return Promise.resolve('');
      return inflator(entries[0]).then(function (bytes) {
        var xml = new TextDecoder('utf-8').decode(bytes);
        var doc = new DOMParser().parseFromString(xml, 'application/xml');
        var ts = doc.getElementsByTagName('w:t');
        var out = [];
        for (var i = 0; i < ts.length; i++) out.push(ts[i].textContent || '');
        return out.join('');
      });
    } catch (e) { return Promise.resolve(''); }
  }

  /* ---------- 统一素材入口 ---------- */
  function collectVisionMaterial(file) {
    var name = String(file && file.name || ''), ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    function fail(notes) {
      return Promise.resolve({ text: '', images: [], filename: name, notes: notes, kind: ext.toLowerCase() });
    }
    return file.arrayBuffer().then(function (ab) {
      if (ext.toLowerCase() === 'pdf') {
        return readPdf(ab, { maxPages: 20 }).then(function (r) {
          return {
            text: r.text, images: r.images, filename: name, kind: 'pdf',
            notes: ['pdf.js 本地渲染 ' + r.pages + '/' + r.total_pages + ' 页，按关键词页优先取图 ' + r.images.length + ' 张'],
            pages: r.pages, total_pages: r.total_pages, page_meta: r.page_meta,
          };
        }).catch(function (e) { return fail(['PDF 本地渲染失败：' + String(e && e.message || e)]); });
      }
      if (ext.toLowerCase() === 'docx') {
        return Promise.all([imagesFromDocx(ab), textsFromDocx(ab)]).then(function (pair) {
          var imgs = pair[0], txt = pair[1];
          return { text: txt, images: imgs, filename: name, kind: 'docx',
            notes: ['DOCX 前端 ZIP 取内嵌图 ' + imgs.length + ' 张；document.xml 正文 ' + txt.length + ' 字'] };
        });
      }
      return Promise.resolve(new TextDecoder('utf-8').decode(ab)).then(function (txt) {
        return { text: txt, images: [], filename: name, kind: ext.toLowerCase(), notes: ['文本型文件，无图片素材'] };
      });
    }, function () { return fail(['文件读取失败']); });
  }

  /* ==========================================================================
   * 渲染层：modelSVG（轴测投影，参考包 L321 移植）+ 节点/杆件表
   * ========================================================================== */
  var GROUP_COLOR = {
    'tower-leg': '#c8f751', 'tower-ring': '#8296ad', 'brace': '#f2b84b',
    'arm': '#ffd34d', 'arm-hang': '#ff6b5a', 'arm-brace': '#8ad0ff',
    'arm-chord': '#ffd34d', 'arm-web': '#f2b84b', 'arm-diaphragm': '#c8a2ff',
    'cad': '#c8f751', 'cad-line': '#8296ad', 'imported': '#c8f751',
    'imported-vision': '#8ad0ff', 'leg': '#c8f751', 'ring': '#8296ad', 'bar': '#c8f751',
  };
  /* 节点 id 展示：契约 id 可能自带 N/n 前缀（tower-extract "N1" / add_node "n45"），也可能纯数字；
     统一渲染成 N1 形式，不出现 NN1 */
  function idLabel(id) {
    var s = String(id);
    return /^n/i.test(s) ? s.toUpperCase() : 'N' + s;
  }
  function nodeSet(m) {
    if (!m) return [];
    var fixed = m.fixed_nodes || [];
    return (m.nodes || []).map(function (n, i) {
      return { id: n.id != null ? n.id : (i + 1), x: n.x, y: n.y, z: n.z,
        fixed: n.fixed || (fixed.indexOf(n.id) >= 0), group: n.group };
    });
  }
  function barSet(m) {
    if (!m) return [];
    return (m.bars || []).map(function (b, i) {
      return { id: b.id != null ? b.id : (i + 1),
        a: b.a != null ? b.a : b.n1, b: b.b != null ? b.b : b.n2,
        section: b.section_id || b.section, group: b.group || 'imported-vision' };
    });
  }
  function modelSVG(m) {
    var ns = nodeSet(m), bs = barSet(m);
    if (!ns.length) {
      return '<div style="padding:14px;color:#f2b84b;border:1px dashed #f2b84b;border-radius:8px">' +
        '本次未返回几何模型（仅设计变量，无逐杆连接表）——按参数在左栏生成塔模板，或提供含节点/杆件表的资料。</div>';
    }
    var az = Math.PI / 4, el = 0.52;
    var ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    function P(n) {
      var x = Number(n.x) || 0, y = Number(n.y) || 0, z = Number(n.z) || 0;
      var x1 = x * ca - y * sa, y1 = x * sa + y * ca;
      return { x: x1, y: -(z * ce - y1 * se) };
    }
    var pts = ns.map(P);
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var W = 560, H = 300, pad = 18;
    var sx = W - 2 * pad, sy = H - 2 * pad;
    var spanX = Math.max(maxX - minX, 1), spanY = Math.max(maxY - minY, 1);
    var sc = Math.min(sx / spanX, sy / spanY) * 0.92;
    function SX(p) { return pad + (p.x - minX) * sc + (sx - spanX * sc) / 2; }
    function SY(p) { return pad + (p.y - minY) * sc + (sy - spanY * sc) / 2; }
    var idIndex = {};
    ns.forEach(function (n, i) { idIndex[String(n.id)] = i; });
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" ' +
      'style="width:100%;background:#0d1218;border:1px solid #232d3a;border-radius:8px">';
    bs.forEach(function (b) {
      var ia = idIndex[String(b.a)], ib = idIndex[String(b.b)];
      if (ia == null || ib == null) return;
      var pa = pts[ia], pb = pts[ib];
      svg += '<line x1="' + SX(pa).toFixed(1) + '" y1="' + SY(pa).toFixed(1) + '" x2="' + SX(pb).toFixed(1) + '" y2="' + SY(pb).toFixed(1) +
        '" stroke="' + (GROUP_COLOR[b.group] || '#8296ad') + '" stroke-width="1" opacity="0.8"/>';
    });
    ns.forEach(function (n, i) {
      var p = pts[i];
      svg += '<circle cx="' + SX(p).toFixed(1) + '" cy="' + SY(p).toFixed(1) +
        '" r="' + (n.fixed ? 4 : 2.5) + '" fill="' + (n.fixed ? '#4ade9b' : '#c8f751') + '"/>' +
        '<text x="' + (SX(p) + 6).toFixed(1) + '" y="' + (SY(p) - 4).toFixed(1) +
        '" font-size="9" fill="#5d6b7d">' + idLabel(n.id) + '</text>';
    });
    svg += '</svg>';
    return svg;
  }
  function nodeTable(m) {
    var ns = nodeSet(m), show = ns.slice(0, 40);
    var h = '<table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-top:6px"><thead><tr>' +
      '<th style="text-align:left;padding:4px 6px;border-bottom:1px solid #2a3340;color:#93a2b5;font-weight:700">ID</th>' +
      '<th style="text-align:left;padding:4px 6px;color:#93a2b5">x</th><th style="text-align:left;padding:4px 6px;color:#93a2b5">y</th>' +
      '<th style="text-align:left;padding:4px 6px;color:#93a2b5">z</th><th style="text-align:left;padding:4px 6px;color:#93a2b5">约束</th>' +
      '</tr></thead><tbody>';
    show.forEach(function (n) {
      h += '<tr><td style="padding:3px 6px;border-bottom:1px solid #1a222c">' + idLabel(n.id) + '</td>' +
        '<td style="padding:3px 6px">' + fmtNum(n.x) + '</td><td style="padding:3px 6px">' + fmtNum(n.y) + '</td>' +
        '<td style="padding:3px 6px">' + fmtNum(n.z) + '</td>' +
        '<td style="padding:3px 6px">' + (n.fixed ? '<b style="color:#4ade9b">固定</b>' : '自由') + '</td></tr>';
    });
    h += '</tbody></table>';
    if (ns.length > show.length) h += '<div style="color:#5d6b7d;font-size:11px;margin-top:4px">共 ' + ns.length + ' 个节点，表中显示前 ' + show.length + ' 个</div>';
    return h;
  }
  function barTable(m) {
    var bs = barSet(m), show = bs.slice(0, 40);
    var h = '<table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-top:6px"><thead><tr>' +
      '<th style="text-align:left;padding:4px 6px;color:#93a2b5;font-weight:700">ID</th>' +
      '<th style="text-align:left;padding:4px 6px;color:#93a2b5">连接</th>' +
      '<th style="text-align:left;padding:4px 6px;color:#93a2b5">截面</th></tr></thead><tbody>';
    show.forEach(function (b) {
      h += '<tr><td style="padding:3px 6px">B' + esc(b.id) + '</td>' +
        '<td style="padding:3px 6px">' + idLabel(b.a) + ' → ' + idLabel(b.b) + '</td>' +
        '<td style="padding:3px 6px">' + esc(b.section || '—') + '</td></tr>';
    });
    h += '</tbody></table>';
    if (bs.length > show.length) h += '<div style="color:#5d6b7d;font-size:11px;margin-top:4px">共 ' + bs.length + ' 根杆件，表中显示前 ' + show.length + ' 根</div>';
    return h;
  }

  /* ==========================================================================
   * 面板层：#tuPanel 自动建（内联样式，宿主零前置）
   * show(d, opts)：d = tower-extract 契约 {ok, model, data:{design_init,material,evidence,unresolved,boundary,doc_type,summary}, source, image_count, llm_model}
   *   也兼容直接传 {data:{...}, model}。autoLoad=true 时调 window.loadExternal（页面已灌过就传 false）。
   * ========================================================================== */
  function panel() {
    var p = document.getElementById('tuPanel');
    if (!p) {
      p = document.createElement('div');
      p.id = 'tuPanel';
      p.style.cssText = 'position:fixed;top:60px;right:14px;width:600px;max-width:92vw;max-height:calc(100vh - 90px);overflow:auto;' +
        'background:#0d1218;border:1px solid #2a3340;border-radius:12px;z-index:2147483000;box-shadow:0 18px 60px rgba(0,0,0,.55);color:#c9d4e3;font-size:12.5px';
      document.body.appendChild(p);
    }
    return p;
  }
  function panelHead(title, sub) {
    return '<div style="display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #1c2530">' +
      '<div style="flex:1;min-width:0"><div style="color:#c8f751;font-weight:800;font-size:13.5px">' + title + '</div>' +
      (sub ? '<div style="color:#5d6b7d;font-size:10.5px;margin-top:2px">' + sub + '</div>' : '') + '</div>' +
      '<button id="tuClose" type="button" style="border:1px solid #2a3340;background:transparent;color:#93a2b5;border-radius:6px;padding:4px 10px;cursor:pointer">✕ 关闭</button></div>';
  }
  function bindClose() {
    var b = document.getElementById('tuClose');
    if (b) b.onclick = function () { var p = document.getElementById('tuPanel'); if (p) p.style.display = 'none'; };
  }
  function show(d, opts) {
    opts = opts || {};
    d = d || {};
    var raw = d.data || d;
    var m = d.model || raw.model || null;
    var L = [panelHead('计算书理解 · ' + esc(opts.filename || raw.filename || ''),
      esc((d.engine || d.source || 'vision-llm')) + ((d.llm_model || raw.model_name) ? ' · ' + esc(d.llm_model || raw.model_name) : '') +
      ((d.image_count != null || raw.image_count != null) ? ' · 图 ' + (d.image_count != null ? d.image_count : raw.image_count) + ' 张' : ''))];
    if (raw.summary) L.push('<div class="tu-k">判定：<b>' + esc(raw.doc_type || '—') + '</b> · ' + esc(raw.summary) + '</div>');
    if (m && m.nodes && m.nodes.length) {
      L.push('<div style="padding:10px 14px 2px;color:#93a2b5;font-size:11px;font-weight:700">▣ 结构模型（轴测投影 · 识别结果）</div>');
      L.push('<div style="padding:0 14px">' + modelSVG(m) + '</div>');
      L.push('<div style="padding:0 14px"><details open style="margin-top:6px"><summary style="cursor:pointer;color:#c8f751;font-weight:700;font-size:12px">' +
        '节点 ' + m.nodes.length + ' / 杆件 ' + ((m.bars || []).length) + '</summary><div style="max-height:280px;overflow:auto;margin-top:4px">' +
        nodeTable(m) + barTable(m) + '</div></details></div>');
    } else if (raw.design_init || raw.material) {
      L.push('<div style="padding:10px 14px 2px;color:#f2b84b;font-size:11.5px">仅识别到设计变量/材料参数，无逐杆几何——画布可「按几何生成」模板，参数已回填。</div>');
    }
    var ev = raw.evidence || [];
    if (ev.length) {
      L.push('<div style="padding:8px 14px 2px;color:#93a2b5;font-size:11px;font-weight:700">◈ 证据（' + ev.length + ' 条，前 10）</div>');
      L.push('<div style="padding:0 14px;color:#8b98ab;font-size:11px;line-height:1.7">' + ev.slice(0, 10).map(function (e) {
        return '<div>' + esc(String(e.field || '')) + '：' + esc(String(e.raw || '').slice(0, 60)) +
          ((e.line != null) ? ' <span style="color:#5d6b7d">（原文行 ' + e.line + '）</span>' : ' <span style="color:#8ad0ff">（来自图片）</span>') + '</div>';
      }).join('') + '</div>');
    }
    if ((raw.unresolved || []).length) {
      L.push('<div style="padding:6px 14px;color:#f2b84b;font-size:11px">不确定字段：' + esc(raw.unresolved.slice(0, 12).join('、')) + '</div>');
    }
    L.push('<div style="padding:8px 14px 14px;color:#5d6b7d;font-size:11px;line-height:1.6">⚠ 图中推断的节点坐标为<b style="color:#f2b84b">推断值（非图纸实测）</b>' +
      (raw.boundary ? ' · 边界：' + esc(raw.boundary).slice(0, 120) : '') + '，所有数值须对照原件核对后使用。</div>');
    var p = panel();
    p.innerHTML = L.join('');
    p.style.display = 'block';
    bindClose();
    /* autoLoad 时才自动灌画布（页面导入链路已 loadExternal 时传 false，避免双灌） */
    if (opts.autoLoad && m && m.nodes && m.nodes.length && typeof global.loadExternal === 'function') {
      try {
        global.loadExternal(m.nodes, barSet(m).map(function (b, i) {
          return { id: i + 1, a: b.a, b: b.b, section: b.section || '3x3', group: b.group };
        }), { view: 'iso', fixed: m.fixed_nodes || [] });
      } catch (e) { }
    }
    return p;
  }
  function showPending(filename, msg) {
    var p = panel();
    p.style.display = 'block';
    p.innerHTML = panelHead('正在识别 · ' + esc(filename || ''), '') +
      '<div style="padding:26px 14px;color:#93a2b5;font-size:12.5px;line-height:1.8">' +
      '<div style="color:#c8f751;font-weight:700">多模态 LLM 图文识别中…</div>' +
      '<div style="font-size:11px;color:#5d6b7d">' + esc(msg || '通常 10–60 秒，请勿关闭本页。图片越多越慢。') + '</div></div>';
    bindClose();
    return p;
  }
  function showError(filename, msg) {
    var p = panel();
    p.style.display = 'block';
    p.innerHTML = panelHead('识别失败 · ' + esc(filename || ''), '') +
      '<div style="padding:16px 14px;color:#ff6b5a;font-size:12.5px;line-height:1.7">' + esc(msg || '未知错误') +
      '<div style="margin-top:8px;color:#5d6b7d;font-size:11px">排查：① LLM 通道是否配置（本地 .env / 云端 system_config）② 文件是否加密 ③ 网络</div></div>';
    bindClose();
    return p;
  }

  global.TU = {
    VERSION: VERSION,
    readPdf: readPdf,
    imagesFromDocx: imagesFromDocx,
    textsFromDocx: textsFromDocx,
    collectVisionMaterial: collectVisionMaterial,
    modelSVG: modelSVG,
    nodeTable: nodeTable,
    barTable: barTable,
    show: show,
    showPending: showPending,
    showError: showError,
    esc: esc,
  };
  /* 兼容：import-vision.js 旧导出名（design.html 迁移期） */
  global.ImportVision = global.ImportVision || global.TU;
})(typeof window !== 'undefined' ? window : this);
