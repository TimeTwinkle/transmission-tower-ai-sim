/* doc-classifier.js — 约束文档相关性判定（是/否 + 相似度）
 * 用 keyword_seed 的命中比例作为相似度，达到阈值判为"输电塔约束文档"。
 * 种子词与阈值从 server/data/reference/contest_corpus.json 读，可被调用方覆盖。
 * 纯函数，无 IO（除读取种子文件），可跨环境复用。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_THRESHOLD = 0.25;

function loadSeed(rootDir) {
  try {
    const p = path.join(rootDir || process.cwd(), 'server/data/reference/contest_corpus.json');
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(j.keyword_seed) ? j.keyword_seed : [];
  } catch { return []; }
}

/**
 * @param {string} text 文档正文
 * @param {{keywords?:string[], threshold?:number, rootDir?:string}} [opts]
 */
function classifyConstraintDoc(text, opts) {
  const o = opts || {};
  const keywords = (o.keywords && o.keywords.length) ? o.keywords : loadSeed(o.rootDir);
  const threshold = Number.isFinite(o.threshold) ? o.threshold : DEFAULT_THRESHOLD;
  const s = String(text || '');
  const hits = keywords.filter((k) => s.includes(k));
  const score = keywords.length ? +(hits.length / keywords.length).toFixed(3) : 0;
  return {
    is_constraint_doc: score >= threshold,
    score,
    hits,
    missing: keywords.filter((k) => !s.includes(k)),
    total_keywords: keywords.length,
    threshold,
    note: `命中 ${hits.length}/${keywords.length}（${score}），阈值 ${threshold}`,
  };
}

module.exports = { classifyConstraintDoc, loadSeed, DEFAULT_THRESHOLD };
