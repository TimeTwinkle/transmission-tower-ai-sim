/* =====================================================================
 * server/agent/source-anchor.js — 源锚定验证（source-anchored verification）
 * ---------------------------------------------------------------------
 * 纯 Node、零依赖、确定性：给「抽取主张」逐个校验「可验证锚点」，不依赖 LLM 自评。
 *
 * 选型：检索过 extract-document-data / SAV-Grounding / langchain-extract 等，无一满足
 * 「MIT/Apache + Node 兼容 + 代码级锚点校验」，且多为 LLM 抽取框架（与本项目「数值靠
 * Node 内核、LLM 只归纳、零依赖」冲突）。故按同规则自建最小模块。
 *
 * 规则（普通代码，非 LLM）：
 *   · 每个主张必须带 evidence（原文片段）；无 evidence = 裸填 → status=orphan（拒绝）
 *   · 源文本做「归一化子串定位」，得 page + 页内字符偏移 char_offset
 *   · 取值（数字骨架，去单位）必须出现在锚点窗口（片段 ± window）内 → anchored
 *   · evidence 片段源里找不到 → not_found；片段在但取值对不上 → rejected（打回）
 *   · 绝不把无法锚定的裸数值当通过。
 *
 * 输出（与项目 provenance/evidence 同构）：
 *   claims: [{ id, value, status, anchor?, reason? }]  status ∈ anchored|rejected|not_found|orphan
 * ===================================================================== */
'use strict';

const VERSION = '2026-12-02.1';

/* 归一化：NFKC（全角→半角）+ 去空白 + 小写，用于跨写法的子串定位。 */
function normalize(s) {
  if (s == null) return '';
  return String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/* 取值的可锚定数字骨架：去单位/千分位，保留数字+小数/负号。 */
function valueToken(value) {
  if (value == null) return '';
  let s = String(value).replace(/[,\s]/g, '');
  s = s.replace(/[^\d.\-+]/g, '');
  return s;
}

/* 归一化下标 i 对应原文下标 map[i]（跳过原文中归一化后为空的位置）。 */
function buildMap(origText) {
  const norm = normalize(origText);
  const map = new Array(norm.length);
  let o = 0;
  for (let i = 0; i < norm.length; i++) {
    while (o < origText.length && normalize(origText[o]) === '') o++;
    map[i] = o < origText.length ? o : origText.length - 1;
    o++;
  }
  return map;
}

/**
 * @param {object} source { text?: string, pages?: [{page?, text}] }
 * @param {Array}  claims [{ id, value, evidence?: string|{raw,page?}, page? }]
 * @param {object} [opts] { window?: number }
 */
function verify(source, claims, opts) {
  opts = opts || {};
  const windowSize = Number(opts.window != null ? opts.window : 40);
  const pages = source && Array.isArray(source.pages) && source.pages.length ? source.pages : null;

  // 搜索目标：[{ page, norm, map, origText }]
  let targets;
  if (pages) {
    targets = pages.map((pg, i) => {
      const origText = String(pg.text || '');
      return { page: pg.page != null ? pg.page : i + 1, norm: normalize(origText), map: buildMap(origText), origText };
    });
  } else {
    const origText = String(source && source.text != null ? source.text : '');
    targets = [{ page: 1, norm: normalize(origText), map: buildMap(origText), origText }];
  }

  const outClaims = [];
  const summary = { total: 0, anchored: 0, rejected: 0, not_found: 0, orphan: 0 };

  (Array.isArray(claims) ? claims : []).forEach((c) => {
    summary.total++;
    const id = c && c.id != null ? String(c.id) : '';
    const value = c ? c.value : undefined;
    const ev = c && c.evidence != null ? (typeof c.evidence === 'string' ? { raw: c.evidence } : c.evidence) : {};
    const evRaw = ev.raw != null ? String(ev.raw) : '';
    const evPage = ev.page != null ? ev.page : (c && c.page != null ? c.page : null);

    /* 规则 0：无 evidence = 裸填 → orphan（拒绝，禁进结论） */
    if (!evRaw.trim()) {
      summary.orphan++;
      outClaims.push({ id, value, status: 'orphan', reason: '无 evidence 原文片段（裸填，禁止进结论）' });
      return;
    }
    const evNorm = normalize(evRaw);
    if (!evNorm) { summary.orphan++; outClaims.push({ id, value, status: 'orphan', reason: 'evidence 归一化后为空' }); return; }

    /* 定位 evidence 片段（指定页优先，否则全源） */
    let hit = null;
    const scoped = targets.filter(t => evPage == null || t.page === evPage);
    for (const t of (scoped.length ? scoped : targets)) {
      const at = t.norm.indexOf(evNorm);
      if (at >= 0) { hit = { t, at }; break; }
    }
    if (!hit) {
      summary.not_found++;
      outClaims.push({ id, value, status: 'not_found', reason: 'evidence 片段在源中未定位到（' + evRaw.slice(0, 24) + '…）' });
      return;
    }
    const t = hit.t, atNorm = hit.at;
    const atOrig = t.map[atNorm] != null ? t.map[atNorm] : atNorm;
    const endNorm = atNorm + evNorm.length - 1;
    const endOrig = (endNorm >= 0 && endNorm < t.map.length && t.map[endNorm] != null) ? t.map[endNorm] : atOrig;
    const snippet = t.origText.slice(atOrig, endOrig + 1);

    /* 取值校验：数字骨架须出现在「片段 ± window」归一化窗口内 */
    const vTok = valueToken(value);
    let valueAnchored;
    if (vTok) {
      const lo = Math.max(0, atNorm - windowSize);
      const hi = Math.min(t.norm.length, atNorm + evNorm.length + windowSize);
      valueAnchored = t.norm.slice(lo, hi).indexOf(vTok) >= 0;
    } else {
      valueAnchored = true; // 非数字值（枚举/文本）：片段命中即视为已锚
    }

    if (valueAnchored) {
      summary.anchored++;
      outClaims.push({ id, value, status: 'anchored', anchor: {
        type: 'text', page: t.page, char_offset: atOrig, char_offset_norm: atNorm,
        snippet: snippet.slice(0, 120), window: windowSize, source_type: pages ? 'page' : 'text',
      } });
    } else {
      summary.rejected++;
      outClaims.push({ id, value, status: 'rejected', reason: '锚点片段命中但取值在窗口内对不上', anchor: {
        type: 'text', page: t.page, char_offset: atOrig, char_offset_norm: atNorm, snippet: snippet.slice(0, 120), matched: false,
      } });
    }
  });

  return { ok: true, module: 'source-anchor', version: VERSION, claims: outClaims, summary };
}

module.exports = { VERSION, verify, normalize, valueToken };
