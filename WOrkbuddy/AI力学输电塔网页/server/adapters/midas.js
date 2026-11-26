/* midas.js — MIDAS 可选适配器（可插拔范式的"外部引擎"示意）。
 * 硬规则：
 *  - key / URL 只从环境变量读取（MIDAS_API_URL / MIDAS_MAPI_KEY / MIDAS_ENDPOINT）；
 *  - 绝不写日志、不回显 key、不写盘；
 *  - 未配置或探测失败 → supports()=false，solve() 如实抛错，不返回编造数值；
 *  - 当前项目默认计算源是本地公式内核（formula），本适配器不参与默认链路。
 */
'use strict';

function configured() {
  const url = process.env.MIDAS_API_URL || process.env.MIDAS_ENDPOINT || '';
  const key = process.env.MIDAS_MAPI_KEY || process.env.MIDAS_API_KEY || '';
  return Boolean(url && key);
}

/** 只返回是否配置，不返回任何凭据值 */
function status() {
  return {
    adapter: 'midas',
    configured: configured(),
    url_set: Boolean(process.env.MIDAS_API_URL || process.env.MIDAS_ENDPOINT),
    key_set: Boolean(process.env.MIDAS_MAPI_KEY || process.env.MIDAS_API_KEY),
    note: configured()
      ? 'MIDAS 凭据已在环境变量中设置；调用走服务端，不经前端'
      : '未设置 MIDAS_API_URL / MIDAS_MAPI_KEY（或 MIDAS_ENDPOINT / MIDAS_API_KEY），适配器待接入',
  };
}

function supports() { return configured(); }

/** 预留：经服务端调用 MIDAS REST/MCP；未配置即如实失败 */
async function solve(/* params */) {
  if (!configured()) {
    const e = new Error('MIDAS 未配置：未设置环境变量 MIDAS_API_URL / MIDAS_MAPI_KEY，未执行求解');
    e.code = 'MIDAS_NOT_CONFIGURED';
    throw e;
  }
  // 真正接入时在此用 fetch + MAPI-Key 头调用 /DB/SECT → /DOC/ANAL → /DOC/EXPORT；
  // 字段名按版本宽松提取，取不到就抛错，绝不填假数。此处保持未实现。
  const e = new Error('MIDAS 适配器已检测到凭据，但本版本未启用真实调用（默认公式内核可完成全部演示）');
  e.code = 'MIDAS_CALL_NOT_ENABLED';
  throw e;
}

module.exports = { status, supports, solve, configured };
