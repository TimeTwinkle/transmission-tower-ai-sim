/* instance-store.js — 约束实例仓库（业务生成物）
 * 每次上传文件走一遍，生成一个带编号的实例，任何文件名都不写死。
 *   编号：INS-<yyyymmdd-HHMMSS>-<sha256 前 8 位>
 *   目录：server/data/instances/<instance_id>/
 *     source.json       源文件元信息（原文件名、大小、sha256、时间、读取方式）
 *     constraints.json  分类结果 + 抽取出的 facts + 未解析项
 * 同一文件同一秒重复上传幂等；跨秒或不同文件生成新编号。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeInstanceId(buffer, now) {
  const h = sha256(buffer).slice(0, 8);
  const d = now || new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `INS-${ts}-${h}`;
}

/* 只读托管（如 FunctionWeb）用 TOWER_WRITE_DIR 指向可写临时目录；本地默认仍在仓库内 */
function instancesBase(rootDir) {
  const w = process.env.TOWER_WRITE_DIR;
  if (w) return path.join(w, 'instances');
  return path.join(rootDir || process.cwd(), 'server/data/instances');
}

function instanceDir(rootDir, id) {
  return path.join(instancesBase(rootDir), id);
}

/**
 * @param {{rootDir?:string, filename:string, buffer:Buffer, readResult:object, classification:object, facts?:object, unresolved?:string[]}} input
 */
function createInstance(input) {
  const root = input.rootDir || process.cwd();
  const id = makeInstanceId(input.buffer);
  const dir = instanceDir(root, id);
  fs.mkdirSync(dir, { recursive: true });

  const source = {
    instance_id: id,
    original_filename: input.filename,
    bytes: input.buffer.length,
    sha256: sha256(input.buffer),
    created_at: new Date().toISOString(),
    read_method: input.readResult && input.readResult.method,
    read_quality: input.readResult && input.readResult.quality,
    evidence: input.readResult && input.readResult.evidence,
  };
  const constraints = {
    schema: 'constraint_instance',
    schema_version: '2.0',
    instance_id: id,
    created_at: source.created_at,
    classification: input.classification || null,
    facts: input.facts || {},
    unresolved: input.unresolved || [],
    provenance: {
      source_file: 'source.json',
      meta_schema: 'server/data/reference/constraint-schema.json',
      criteria_provenance: 'server/data/reference/criteria_provenance_map.json',
    },
  };

  const sourcePath = path.join(dir, 'source.json');
  const constraintsPath = path.join(dir, 'constraints.json');
  fs.writeFileSync(sourcePath, JSON.stringify(source, null, 2), 'utf8');
  fs.writeFileSync(constraintsPath, JSON.stringify(constraints, null, 2), 'utf8');
  return { ok: true, instance_id: id, dir, source_path: sourcePath, constraints_path: constraintsPath };
}

function listInstances(rootDir) {
  const base = instancesBase(rootDir);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base)
    .filter((n) => /^INS-\d{8}-\d{6}-[0-9a-f]{8}$/.test(n))
    .sort()
    .map((id) => {
      const dir = path.join(base, id);
      let created_at = null;
      try { created_at = JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8')).created_at; } catch (_) {}
      return { instance_id: id, dir, created_at };
    });
}

module.exports = { createInstance, makeInstanceId, listInstances, instancesBase, sha256 };
