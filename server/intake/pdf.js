/* server/intake/pdf.js — 零依赖 PDF 文本抽取（真实解析，不做 OCR）。
 *
 * 能力边界（诚实声明）：
 *  - 解析 PDF 对象表、FlateDecode 流、页面树 /Pages → /Kids、每页 /Resources /Font；
 *  - 逐字体读取 /ToUnicode CMap（bfchar / bfrange / codespacerange），按编码长度映射到 Unicode；
 *  - 解析内容流的文本算子 Tj / TJ / ' / "，按 Td/TD/T* 还原行结构；
 *  - 无文字层（扫描件、纯图片导出）时返回 text_layer:false + 页数 + 图片对象数 + 原因，绝不编造正文；
 *  - 对象流（/ObjStm）只做提示：若文本对象被压缩进对象流，会明确标注"部分对象未解析"。
 * 不引入 npm 依赖，不发网络请求。
 */
'use strict';
const zlib = require('node:zlib');

const MAX_STREAM = 64 * 1024 * 1024;

function inflate(buf) {
  if (!buf || !buf.length) return null;
  try { return zlib.inflateSync(buf); } catch (_) { }
  try { return zlib.inflateRawSync(buf); } catch (_) { }
  try { return zlib.inflateSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch (_) { }
  return null;
}

/** PDF 对象表：num → {num, dict, raw(未解压的流字节 Buffer|null)} */
function parseObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map();
  const re = /(?:^|[\s>\]])(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const bodyStart = m.index + m[0].length;
    const endIdx = s.indexOf('endobj', bodyStart);
    if (endIdx < 0) break;
    const body = s.slice(bodyStart, endIdx);
    let dict = body;
    let raw = null;
    const st = body.search(/\bstream\b/);
    if (st >= 0) {
      dict = body.slice(0, st);
      let dataStart = bodyStart + st + 6; // 跳过 'stream'
      // 跳过 stream 后的 EOL（\r\n 或 \n 或 \r）
      const c0 = s.charCodeAt(dataStart), c1 = s.charCodeAt(dataStart + 1);
      if (c0 === 13 && c1 === 10) dataStart += 2;
      else if (c0 === 10 || c0 === 13) dataStart += 1;
      const en = body.lastIndexOf('endstream');
      const dataEnd = en >= 0 ? bodyStart + en : endIdx;
      if (dataEnd > dataStart) raw = buf.subarray(dataStart, dataEnd);
      // 用 /Length 精确裁剪（若为直接整数）
      const lm = dict.match(/\/Length\s+(\d+)/);
      if (lm && Number(lm[1]) <= raw.length) raw = raw.subarray(0, Number(lm[1]));
    }
    objs.set(num, { num, dict, raw });
    re.lastIndex = endIdx + 6;
  }
  return objs;
}

function refOf(dict, key) {
  const re = new RegExp('/' + key + '\\s+(\\d+)\\s+\\d+\\s+R');
  const m = String(dict || '').match(re);
  return m ? Number(m[1]) : null;
}

function inlineDictOf(dict, key) {
  const s = String(dict || '');
  const i = s.indexOf('/' + key);
  if (i < 0) return null;
  const j = s.indexOf('<<', i);
  if (j < 0) return null;
  let d = 0, k = j;
  for (; k < s.length; k++) {
    if (s[k] === '<' && s[k + 1] === '<') { d++; k++; continue; }
    if (s[k] === '>' && s[k + 1] === '>') { d--; k++; if (!d) break; }
  }
  return s.slice(j, k + 1);
}

function resolveDict(objs, dict, key) {
  const inl = inlineDictOf(dict, key);
  if (inl) return inl;
  const r = refOf(dict, key);
  if (r != null && objs.has(r)) return objs.get(r).dict;
  return null;
}

function isFlate(dict) { return /\/FlateDecode/.test(dict || ''); }
function hasPredictor(dict) { return /\/Predictor\s+([1-9]\d*)/.test(dict || '') && !/\/Predictor\s+1\b/.test(dict || ''); }

function streamData(objs, obj) {
  if (!obj || !obj.raw) return null;
  if (!isFlate(obj.dict)) return obj.raw;
  const out = inflate(obj.raw);
  if (!out) return null;
  if (hasPredictor(obj.dict)) return null; // 预测器流（多为 xref/图像），不用于文本
  return out;
}

/* ---------- ToUnicode CMap ---------- */
function hexToStr(hex) {
  const h = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!h) return '';
  const b = Buffer.from(h.length % 2 ? h + '0' : h, 'hex');
  if (b.length >= 2 && b.length % 2 === 0) {
    const le = Buffer.from(b); le.swap16();
    const s = le.toString('utf16le');
    if (!/[\u0000-\u0008\u000e-\u001f]/.test(s)) return s;
  }
  return b.toString('latin1');
}

function parseCMap(text) {
  const map = new Map();
  let codeLen = 0;
  const cps = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
  if (cps) {
    const m = cps[1].match(/<([0-9a-fA-F]+)>/);
    if (m) codeLen = m[1].length / 2;
  }
  const bfc = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = bfc.exec(text))) {
    const pairs = m[1].match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g) || [];
    for (const p of pairs) {
      const mm = p.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/);
      if (mm) map.set(mm[1].toUpperCase(), hexToStr(mm[2]));
    }
  }
  const bfr = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfr.exec(text))) {
    const body = m[1];
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([\s\S]*?)\])/g;
    let r;
    while ((r = re.exec(body))) {
      const lo = parseInt(r[1], 16), hi = parseInt(r[2], 16);
      const width = r[1].length;
      if (!(hi >= lo) || hi - lo > 65535) continue;
      if (r[3] != null) {
        const dst = Buffer.from(r[3].length % 2 ? r[3] + '0' : r[3], 'hex');
        for (let c = lo; c <= hi; c++) {
          const b = Buffer.from(dst);
          // 末位递增（按 UTF-16 码元）
          let v = b.length >= 2 ? b.readUInt16BE(b.length - 2) + (c - lo) : b[0] + (c - lo);
          if (b.length >= 2) b.writeUInt16BE(v & 0xffff, b.length - 2);
          else b[0] = v & 0xff;
          const le = Buffer.from(b); if (le.length % 2 === 0) le.swap16();
          map.set(c.toString(16).toUpperCase().padStart(width, '0'), le.length % 2 === 0 ? le.toString('utf16le') : b.toString('latin1'));
        }
      } else if (r[4] != null) {
        const items = r[4].match(/<([0-9a-fA-F]*)>/g) || [];
        items.forEach((it, k) => {
          const hx = it.replace(/[<>]/g, '');
          map.set((lo + k).toString(16).toUpperCase().padStart(width, '0'), hexToStr(hx));
        });
      }
    }
  }
  return { map, codeLen: codeLen || (map.size ? guessLen(map) : 1) };
}
function guessLen(map) {
  for (const k of map.keys()) return Math.max(1, Math.round(k.length / 2));
  return 1;
}

/* ---------- 内容流文本算子 ---------- */
function unescapeLiteral(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c !== '\\') { out.push(src.charCodeAt(i) & 0xff); continue; }
    const n = src[++i];
    if (n == null) break;
    if (n === 'n') out.push(10);
    else if (n === 'r') out.push(13);
    else if (n === 't') out.push(9);
    else if (n === 'b') out.push(8);
    else if (n === 'f') out.push(12);
    else if (n === '(' || n === ')' || n === '\\') out.push(n.charCodeAt(0));
    else if (n === '\n') { /* 行续接 */ }
    else if (n === '\r') { if (src[i + 1] === '\n') i++; }
    else if (n >= '0' && n <= '7') {
      let oct = n;
      for (let k = 0; k < 2 && src[i + 1] >= '0' && src[i + 1] <= '7'; k++) oct += src[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else out.push(n.charCodeAt(0) & 0xff);
  }
  return Buffer.from(out);
}

function hexBytes(src) {
  let h = src.replace(/[^0-9a-fA-F]/g, '');
  if (h.length % 2) h += '0';
  return Buffer.from(h, 'hex');
}

/** 用字体 cmap 解码一段字节（按 codeLen 切分；无 cmap 时按 UTF-16BE / latin1 回退） */
function decodeBytes(bytes, font) {
  if (!bytes || !bytes.length) return '';
  const cm = font && font.map;
  const len = font && font.codeLen ? font.codeLen : 1;
  let out = '';
  if (cm && cm.size) {
    for (let i = 0; i + len <= bytes.length; i += len) {
      const key = bytes.subarray(i, i + len).toString('hex').toUpperCase();
      const v = cm.get(key);
      if (v != null) out += v;
      else if (len === 1) out += String.fromCharCode(bytes[i]);
    }
    return out;
  }
  // 无 ToUnicode：启发式判断 UTF-16BE（大量 0x00 高位）
  let zeros = 0;
  for (let i = 0; i < bytes.length; i += 2) if (bytes[i] === 0) zeros++;
  if (bytes.length >= 4 && zeros >= bytes.length / 4) {
    const b = Buffer.from(bytes); if (b.length % 2) return '';
    b.swap16();
    const s = b.toString('utf16le');
    if (readability(s) >= 0.6) return s;
  }
  // 其余按可见字符回退（丢弃 C1 控制符与 CID 高位乱码）
  let plain = '';
  for (const b of bytes) {
    if (b === 9 || b === 10) { plain += b === 10 ? '\n' : ' '; continue; }
    if (b >= 32 && b !== 127 && !(b >= 0x80 && b <= 0x9f)) plain += String.fromCharCode(b);
  }
  return plain;
}

/** 可读字符占比：CJK 区段 + 可见 ASCII + 常用工程符号。用来判定"是否真有文字层" */
function readability(s) {
  const chars = [...String(s || '').replace(/\s/g, '')];
  if (!chars.length) return 0;
  let ok = 0;
  for (const ch of chars) {
    const c = ch.codePointAt(0);
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3000 && c <= 0x303f) ||
        (c >= 0xff00 && c <= 0xffef) || (c >= 0x20 && c <= 0x7e)) { ok++; continue; }
    if ('×÷±°²³·—…《》“”‘’、。；：'.includes(ch)) ok++;
  }
  return ok / chars.length;
}

function estWidth(s, fs) {
  let w = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    w += (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xff00 && c <= 0xffef) ? fs : fs * 0.52;
  }
  return w;
}

/** 内容流 → 文本：记录每个文本块的 Tm/Td 位置，按行重建（Word 逐字 Tm 也能正确成行） */
function decodeContent(streamText, fontResolver) {
  let curFont = null, fontSize = 10, scale = 1;
  let x = 0, y = 0, tmHits = 0;
  const items = []; // {t, x, y}
  const push = (t) => { if (t) items.push({ t, x, y }); };

  const opRe = new RegExp([
    '\\/([A-Za-z0-9#_.+\\-]+)\\s+([-+]?[\\d.]+)\\s+Tf',                       // 1,2
    '([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+Tm', // 3..8
    '([-+]?[\\d.]+)\\s+([-+]?[\\d.]+)\\s+TD?',                                  // 9,10
    '(\\((?:\\\\.|[^()\\\\])*\\)|<[0-9A-Fa-f\\s]+>)\\s*(?:Tj|\'|")',            // 11
    '\\[((?:\\((?:\\\\.|[^()\\\\])*\\)|<[^>]*>|[^\\]])*)\\]\\s*TJ',              // 12
    '(T\\*)'                                                                    // 13
  ].join('|'), 'g');

  let m;
  while ((m = opRe.exec(streamText))) {
    if (m[1] != null) {
      curFont = fontResolver(m[1]);
      fontSize = Math.abs(Number(m[2])) || fontSize;
    } else if (m[3] != null) {
      const a = Number(m[3]), d = Number(m[6]);
      scale = Math.abs(d) || Math.abs(a) || 1;
      x = Number(m[7]); y = Number(m[8]);
      tmHits++;
    } else if (m[9] != null) {
      x += Number(m[9]) * scale; y += Number(m[10]) * scale;
      tmHits++;
    } else if (m[11] != null) {
      const s = m[11];
      const t = s[0] === '('
        ? decodeBytes(unescapeLiteral(s.slice(1, -1)), curFont)
        : decodeBytes(hexBytes(s.slice(1, -1)), curFont);
      const op = m[0].trim().slice(-1);
      if (op === "'" || op === '"') { y += fontSize * scale * 1.25; x = 0; }
      push(t);
      x += estWidth(t, fontSize * scale);
    } else if (m[12] != null) {
      const inner = m[12];
      const itemRe = /(\((?:\\\\.|[^()\\\\])*\))|<([0-9A-Fa-f\s]+)>|([-+]?[\d.]+)/g;
      let it, acc = '';
      while ((it = itemRe.exec(inner))) {
        if (it[1] != null) {
          const t = decodeBytes(unescapeLiteral(it[1].slice(1, -1)), curFont);
          acc += t; x += estWidth(t, fontSize * scale);
        } else if (it[2] != null) {
          const t = decodeBytes(hexBytes(it[2]), curFont);
          acc += t; x += estWidth(t, fontSize * scale);
        } else if (it[3] != null) {
          x -= Number(it[3]) / 1000 * fontSize * scale;
        }
      }
      push(acc);
    } else if (m[13] != null) {
      y += fontSize * scale * 1.25;
      tmHits++;
    }
  }

  // 完全没有定位算子 → 顺序拼接兜底
  if (!tmHits) return items.map(i => i.t).join('');
  // 按 y 分行：y 差超过 0.6 字高视为换行；行内按 x 间隙补空格
  const tol = Math.max(1.5, Math.min(6, fontSize * scale * 0.7));
  const lines = [];
  let cur = null;
  const isCjk = c => c && /[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/.test(c);
  for (const it of items) {
    if (!cur || Math.abs(it.y - cur.y) > tol) {
      cur = { y: it.y, parts: [], cursor: it.x };
      lines.push(cur);
    }
    const gap = it.x - cur.cursor;
    if (cur.parts.length && gap > Math.max(1, fontSize * scale * 0.6)) {
      const prev = cur.parts.join('').slice(-1), next = String(it.t)[0] || '';
      const noSpace = (isCjk(prev) && isCjk(next)) ||
        '、。，；：？！）》”’…％'.includes(next) || '（《“‘'.includes(prev);
      if (!noSpace) cur.parts.push(' '); // 中文/标点之间不插空格
    }
    cur.parts.push(it.t);
    cur.cursor = it.x + estWidth(it.t, fontSize * scale);
  }
  return lines.map(l => l.parts.join('').replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n');
}

/* ---------- 页面树 ---------- */
function pageObjects(objs) {
  const pages = [];
  let catalog = null;
  for (const o of objs.values()) if (/\/Type\s*\/Catalog/.test(o.dict)) { catalog = o; break; }
  const seen = new Set();
  function walk(num, depth) {
    if (depth > 24 || seen.has(num)) return;
    seen.add(num);
    const o = objs.get(num);
    if (!o) return;
    if (/\/Type\s*\/Page\b/.test(o.dict)) { pages.push(o); return; }
    const kidsRef = refOf(o.dict, 'Kids');
    if (kidsRef != null) {
      const kd = objs.get(kidsRef);
      const arr = kd ? kd.dict : '';
      const re = /(\d+)\s+\d+\s+R/g;
      let m;
      const nums = [];
      while ((m = re.exec(arr))) nums.push(Number(m[1]));
      for (const k of nums) walk(k, depth + 1);
      return;
    }
    const inl = inlineDictOf(o.dict, 'Kids');
    if (inl) {
      const re = /(\d+)\s+\d+\s+R/g;
      let m;
      while ((m = re.exec(inl))) walk(Number(m[1]), depth + 1);
    }
  }
  if (catalog) {
    const roots = refOf(catalog.dict, 'Pages');
    if (roots != null) walk(roots, 0);
  }
  if (!pages.length) {
    for (const o of [...objs.values()].sort((a, b) => a.num - b.num))
      if (/\/Type\s*\/Page\b/.test(o.dict)) pages.push(o);
  }
  return pages;
}

function pageContentBytes(objs, page) {
  const parts = [];
  const direct = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(page.dict);
  if (direct) {
    const o = objs.get(Number(direct[1]));
    const d = o ? streamData(objs, o) : null;
    if (d) parts.push(d);
  } else {
    const arr = inlineDictOf(page.dict, 'Contents') || '';
    const refs = [...arr.matchAll(/(\d+)\s+\d+\s+R/g)].map(x => Number(x[1]));
    for (const r of refs) {
      const o = objs.get(r);
      const d = o ? streamData(objs, o) : null;
      if (d) parts.push(d);
    }
  }
  return parts.length ? Buffer.concat(parts).toString('latin1') : '';
}

function pageFonts(objs, page, cache) {
  const resDict = resolveDict(objs, page.dict, 'Resources') || '';
  const fontDict = resolveDict(objs, resDict, 'Font') || inlineDictOf(resDict, 'Font') || '';
  const fonts = new Map();
  const re = /\/([A-Za-z0-9#_.+\-]+)\s+(\d+)\s+\d+\s+R/g;
  let m;
  while ((m = re.exec(fontDict))) {
    const name = m[1], num = Number(m[2]);
    if (cache.has(num)) { fonts.set(name, cache.get(num)); continue; }
    const fo = objs.get(num);
    let cm = null;
    if (fo) {
      const tuRef = refOf(fo.dict, 'ToUnicode');
      if (tuRef != null) {
        const to = objs.get(tuRef);
        const d = to ? streamData(objs, to) : null;
        if (d) {
          const txt = d.toString('latin1');
          if (/begincmap/.test(txt)) cm = parseCMap(txt);
        }
      }
    }
    const val = cm ? { map: cm.map, codeLen: cm.codeLen } : null;
    cache.set(num, val);
    fonts.set(name, val);
  }
  return fonts;
}

/** 主入口 */
function extractPdfText(buf, filename = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 8) throw new Error('文件不是有效的 PDF');
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('文件头不是 %PDF-，可能不是 PDF');
  const objs = parseObjects(buf);
  if (!objs.size) throw new Error('PDF 结构损坏：未解析到任何对象');
  const pages = pageObjects(objs);
  const fontCache = new Map();
  const pageTexts = [];
  let objStm = 0, images = 0, cmapFonts = 0;
  for (const o of objs.values()) {
    if (/\/ObjStm/.test(o.dict)) objStm++;
    if (/\/Subtype\s*\/Image/.test(o.dict)) images++;
  }
  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const content = pageContentBytes(objs, pg);
    const fonts = pageFonts(objs, pg, fontCache);
    let t = '';
    if (content) {
      t = decodeContent(content, name => fonts.get(name) || null);
    }
    t = t.replace(/\u0000/g, '')
      .split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim();
    pageTexts.push({ page: i + 1, chars: t.replace(/\s/g, '').length, text: t });
  }
  for (const v of fontCache.values()) if (v && v.map && v.map.size) cmapFonts++;
  const totalChars = pageTexts.reduce((s, p) => s + p.chars, 0);
  const ratio = readability(pageTexts.map(p => p.text).join(''));
  const perPage = pages.length ? totalChars / pages.length : 0;
  const notes = [];
  if (objStm) notes.push(`检测到 ${objStm} 个对象流（/ObjStm），压缩在对象流内的部分文本对象未展开`);
  if (!pages.length) notes.push('未解析到页面树，按对象顺序回退失败');
  // 真文字层判定：总量、页均量、可读率三者同时成立才算
  const textLayer = pages.length > 0 && totalChars >= 60 && perPage >= 30 && ratio >= 0.65;
  if (!textLayer) {
    notes.push(`未提取到可用文字层：${pages.length} 页共 ${totalChars} 字（页均 ${perPage.toFixed(0)} 字，可读率 ${(ratio * 100).toFixed(0)}%），含 ${images} 个图像对象；该 PDF 为扫描件或图片导出，需 OCR 或提供 DOCX 原文`);
  } else {
    notes.push(`文字层：${pages.length} 页 / ${totalChars} 字（可读率 ${(ratio * 100).toFixed(0)}%）；ToUnicode 字体 ${cmapFonts} 个${images ? `；图像对象 ${images} 个` : ''}`);
  }
  return {
    // 无文字层时绝不回传乱码当正文
    text: textLayer ? pageTexts.map(p => p.text).join('\n\n') : '',
    format: 'pdf',
    pages: pages.length,
    text_layer: textLayer,
    readable_ratio: Math.round(ratio * 1000) / 1000,
    page_chars: pageTexts.map(p => ({ page: p.page, chars: p.chars })),
    images,
    fonts_with_cmap: cmapFonts,
    notes: notes.join('；'),
    note_list: notes,
  };
}

module.exports = { extractPdfText, parseCMap, parseObjects, decodeContent };
