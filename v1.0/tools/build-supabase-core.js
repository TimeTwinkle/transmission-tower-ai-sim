/* tools/build-supabase-core.js
 * 从 server/kernel/engine.js 生成 Supabase 云端内核 core.mjs。
 * 唯一真源 = server/kernel/engine.js（IIFE + CommonJS 双导出）；本脚本只做 ESM 包装，不改任何计算逻辑。
 * 用法：node tools/build-supabase-core.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'server', 'kernel', 'engine.js');
const OUT = path.join(ROOT, 'supabase', 'functions', 'tower-solve', 'core.mjs');

const src = fs.readFileSync(SRC, 'utf8');
const sha = crypto.createHash('sha256').update(src).digest('hex').slice(0, 16);

const out = `/* core.mjs — 自动生成，勿手改。
 * 真源：server/kernel/engine.js（sha256:${sha}…）
 * 生成：node tools/build-supabase-core.js
 * 说明：engine.js 是 IIFE + CommonJS 双导出；此处仅包一层 ESM，不改计算逻辑。
 *       index.ts 用具名导入（solve / solveAll / simulateCanvas 等），故同时导出常用接口。
 */
const __win = {};
const __mod = (function (window, module) {
${src}
  return Engine;
})(__win, { exports: {} });

export default __mod;
export const Engine = __mod;

/* 具名导出（与 index.ts 的 import 对齐；键名取自 Engine 的公开 API） */
export const SCHEMA_VERSION = __mod.SCHEMA_VERSION;
export const health = __mod.health;
export const builtin = __mod.builtin;
export const schema = __mod.schema;
export const baseline = __mod.baseline;
export const templateTower = __mod.templateTower;
export const solve = __mod.solve;
export const solveAll = __mod.solveAll;
export const simulateCanvas = __mod.simulateCanvas;
export const simulateLevels = __mod.simulateLevels;
export const intakeExtract = __mod.intakeExtract;
export const parseCad = __mod.parseCad;
export const parseDesignBook = __mod.parseDesignBook;
export const readRequirement = __mod.readRequirement;
`;

fs.writeFileSync(OUT, out, 'utf8');
console.log('[build-supabase-core] 写入 ' + path.relative(ROOT, OUT) + ' (' + out.length + ' 字节 · 源 sha256 ' + sha + ')');
