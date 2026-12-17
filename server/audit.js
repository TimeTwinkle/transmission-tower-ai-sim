/* server/audit.js — Node 侧请求审计（监管兜底：每个 /api/* 调用留痕，可自证"真调过"）。
 *
 * 设计口径：
 *  - 追加写 JSONL（server/data/audit/requests.jsonl），滚动保留最近 2000 条 / 4MB，超了截半。
 *  - 每条记录：时间戳、方法、路径、状态码、耗时、请求体 sha256、响应体 sha256、内核指纹。
 *  - kernelFingerprint() = engine.js 的 sha256（按 mtime 懒刷新）——任何结果都能回溯到"哪一版内核算的"。
 *  - UI 控制台页 /console 与 GET /api/audit 直接展示这些记录；用户可逐条核验"是实算还是预置"。
 *  - 审计失败绝不影响主请求（fail-open，只打一行警告）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
/* 只读托管（如 FunctionWeb）用 TOWER_WRITE_DIR 指向可写临时目录；本地默认仍在仓库内 */
const WRITE_DIR = process.env.TOWER_WRITE_DIR || '';
const AUDIT_DIR = WRITE_DIR ? path.join(WRITE_DIR, 'audit') : path.join(ROOT, 'server/data/audit');
const LOG_FILE = path.join(AUDIT_DIR, 'requests.jsonl');
const MAX_RECORDS = 2000;
const MAX_BYTES = 4 * 1024 * 1024;

const SERVICE = 'tower-node-kernel';
let kernelShaCache = null;   /* { sha, mtimeMs } */

function sha256Buf(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha256Text(t) { return t ? crypto.createHash('sha256').update(String(t)).digest('hex') : null; }

/* 内核指纹：engine.js 内容 sha（按 mtime 失效重算） */
function kernelFingerprint() {
  try {
    const f = path.join(__dirname, 'kernel/engine.js');
    const st = fs.statSync(f);
    if (kernelShaCache && kernelShaCache.mtimeMs === st.mtimeMs) return kernelShaCache.sha;
    const sha = sha256Buf(fs.readFileSync(f));
    kernelShaCache = { sha, mtimeMs: st.mtimeMs };
    return sha;
  } catch (_) { return 'unavailable'; }
}

/* 追加一条记录（滚动截断，永不抛错） */
function record(entry) {
  try {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      service: SERVICE,
      kernel_sha: entry.kernel_sha || kernelFingerprint(),
      method: entry.method,
      path: entry.path,
      status: entry.status,
      ms: entry.ms,
      req_sha: entry.req_sha || null,
      res_sha: entry.res_sha || null,
      res_bytes: entry.res_bytes != null ? entry.res_bytes : null,
      note: entry.note || null,
    }) + '\n';
    fs.mkdirSync(AUDIT_DIR, { recursive: true });
    let needTruncate = false;
    try { needTruncate = fs.statSync(LOG_FILE).size > MAX_BYTES; } catch (_) { /* 新文件 */ }
    if (needTruncate) {
      /* 保留最近一半行再追加，控制体积 */
      const lines = fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split('\n');
      const keep = lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n';
      fs.writeFileSync(LOG_FILE, keep, 'utf8');
    }
    fs.appendFileSync(LOG_FILE, line, 'utf8');
    /* 条目数软上限：超 2×MAX_RECORDS 时截半 */
    const raw = fs.readFileSync(LOG_FILE, 'utf8').trimEnd();
    const count = raw ? raw.split('\n').length : 0;
    if (count > MAX_RECORDS * 2) {
      const lines = raw.split('\n');
      fs.writeFileSync(LOG_FILE, lines.slice(lines.length - MAX_RECORDS).join('\n') + '\n', 'utf8');
    }
  } catch (e) {
    console.warn('[audit] 记录失败（不影响主请求）：' + e.message);
  }
}

/* 读最近 N 条（新 → 旧） */
function recent(n = 50) {
  try {
    if (!fs.existsSync(LOG_FILE)) return [];
    const lines = fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split('\n').filter(Boolean);
    return lines.slice(-n).reverse().map((l) => {
      try { return JSON.parse(l); } catch (_) { return { raw: l }; };
    });
  } catch (_) { return []; }
}

/* 统计摘要（/api/audit 概览） */
function summary() {
  const recs = recent(MAX_RECORDS).slice().reverse();   /* 旧 → 新 */
  const byPath = {};
  let lastTs = null;
  for (const r of recs) {
    const k = r.path || '?';
    byPath[k] = (byPath[k] || 0) + 1;
    if (r.ts) lastTs = r.ts > (lastTs || '') ? r.ts : lastTs;
  }
  return {
    enabled: true,
    file: WRITE_DIR ? 'audit/requests.jsonl' : path.relative(ROOT, LOG_FILE).replace(/\\/g, '/'),
    kernel_sha: kernelFingerprint(),
    records_total: recs.length,
    by_path: Object.entries(byPath).map(([k, v]) => ({ path: k, n: v })).sort((a, b) => b.n - a.n),
    last_ts: lastTs,
  };
}

module.exports = { record, recent, summary, kernelFingerprint, sha256Text, AUDIT_DIR, LOG_FILE };
