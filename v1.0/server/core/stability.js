/* server/core/stability.js — 稳定系数曲线解析（L3 库 · 可选择 · 不写死）
 * 读 reference/stability_curves.json，把「赛题/材料声明的 system(+curve)」解析成
 * 可直接传给内核的 stability 对象：{ system, curve, alpha, source, status }。
 * 原则：status=ready 才返回 alpha；pending_* 返回 null（内核回落 Euler 上界并标注），绝不猜系数。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'data', 'reference', 'stability_curves.json');
let cache = null;

function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch (e) { cache = { systems: {} }; }
  return cache;
}

function systems() {
  const d = load();
  return Object.keys(d.systems || {}).map((k) => ({
    id: k,
    name: (d.systems[k] || {}).name || k,
    method: (d.systems[k] || {}).method || null,
    status: (d.systems[k] || {}).status || 'unknown',
    curves: Object.keys((d.systems[k] || {}).curves || {}),
  }));
}

/**
 * 解析稳定模型。
 * @param {Object} sel { system?: string, curve?: string, alpha?: {a1,a2,a3} }
 * @returns {null | {system, method, curve, alpha?, source, status}}
 *   null = 未选择 / 系数未就绪 → 内核按 Euler 上界处理并标注
 */
function resolve(sel) {
  const s = sel || {};
  const doc = load();
  const sysId = s.system;
  const sys = sysId ? (doc.systems || {})[sysId] : null;
  // 1) 调用方直接给 alpha（custom 或 L1 覆盖）
  if (s.alpha && [s.alpha.a1, s.alpha.a2, s.alpha.a3].every((v) => Number.isFinite(Number(v)))) {
    return {
      system: sysId || 'custom', method: 'alpha_curves', curve: s.curve || null,
      alpha: { a1: Number(s.alpha.a1), a2: Number(s.alpha.a2), a3: Number(s.alpha.a3) },
      source: s.source || (sys && sys.source) || '调用方传入',
      status: 'ready',
    };
  }
  // 2) 库里查（ready 才给方法/系数）
  if (sys && sys.status === 'ready') {
    if (sys.method === 'lambda_c') {
      return { system: sysId, method: 'lambda_c', curve: null, source: s.source || sys.source || '', status: 'ready' };
    }
    const key = s.curve || sys.default_curve;
    const cur = key ? (sys.curves || {})[key] : null;
    if (cur && cur.alpha) {
      return {
        system: sysId, method: 'alpha_curves', curve: key,
        alpha: { a1: Number(cur.alpha.a1), a2: Number(cur.alpha.a2), a3: Number(cur.alpha.a3) },
        source: s.source || sys.source || '', status: 'ready',
      };
    }
  }
  return null;
}

module.exports = { FILE, load, systems, resolve };
