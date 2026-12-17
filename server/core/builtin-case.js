/* builtin-case.js — 内置案例兼容壳（唯一数据源 = server/data/cases/<id>/，由 case-registry 扫描发现）
 * ---------------------------------------------------------------------
 * 2026-12-18 去单一赛事中心化：不再写死 CASE_ID='hehai-2026-tower'。
 * CASE_ID 动态取注册表第一个案例 id；多案例/新增案例只加目录 + case.json，不改本文件。
 * 所有读取走 case-registry.js（values.json / load_cases.json / derived_params.json / 原文）。
 * ===================================================================== */
'use strict';
const registry = require('./case-registry.js');

const ROOT_DEFAULT = require('node:path').join(__dirname, '..', '..');
const FIRST = registry.getCase(null, ROOT_DEFAULT);
const CASE_ID = FIRST ? FIRST.id : null;
const CASE_NAME = FIRST ? FIRST.name : '';

function listCases(rootDir) { return registry.listCases(rootDir); }
function getCase(id, rootDir) { return registry.getCase(id, rootDir); }
function getCaseText(id, rootDir) { return registry.getCaseText(id, rootDir); }

module.exports = { CASE_ID, CASE_NAME, listCases, getCase, getCaseText };
