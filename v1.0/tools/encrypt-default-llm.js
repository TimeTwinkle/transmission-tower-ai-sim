'use strict';
/* =====================================================================
 * tools/encrypt-default-llm.js — 生成「默认 LLM 斜撑」资产（本地跑，产物默认不入库）
 * ---------------------------------------------------------------------
 * 产出（写到 --out，默认 server/default-llm/）：
 *   · public.key      RSA 公钥（PEM）        → 可入库
 *   · private.pem     RSA 私钥（PEM）        → 绝不入库（.gitignore 已挡 *.pem）
 *   · default.llm.enc 加密后的默认配置        → 可入库（无 private.pem 解不开）
 *
 * 加密形态（与 server/agent/default-llm.js 解包端严格对应，零外部依赖）：
 *   外层 RSA-2048/PKCS1v1.5 包「AES-256-GCM 会话密钥」；
 *   内层 AES-256-GCM 包「配置 JSON」；文件三行：base64(encKey)\nbase64(iv)\nbase64(cipher+tag)。
 *
 * 用法（在本机，别把产物提交）：
 *   node tools/encrypt-default-llm.js \
 *     --base-url https://api.example.com/v1 --model my-default-model --api-key sk-xxx \
 *     [--out server/default-llm] [--reuse-keys]
 *   · 不带 --reuse-keys 每次新生成密钥对（轮换用）；带则复用目录里已有 public/private。
 * ===================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return dflt;
}
const has = (name) => process.argv.includes('--' + name);

const outDir = path.resolve(arg('out', 'server/default-llm'));
const baseUrl = arg('base-url', '');
const model = arg('model', '');
const apiKey = arg('api-key', '');
if (!baseUrl && !model && !apiKey) {
  console.log('用法：node tools/encrypt-default-llm.js --base-url <url> --model <m> --api-key <k> [--out <dir>] [--reuse-keys]');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const pubPath = path.join(outDir, 'public.key');
const privPath = path.join(outDir, 'private.pem');
const encPath = path.join(outDir, 'default.llm.enc');

/* 密钥对：--reuse-keys 且已有就复用，否则新生成 */
let publicKey, privateKey;
if (has('reuse-keys') && fs.existsSync(pubPath) && fs.existsSync(privPath)) {
  publicKey = fs.readFileSync(pubPath, 'utf8');
  privateKey = fs.readFileSync(privPath, 'utf8');
  console.log('· 复用已有密钥对（--reuse-keys）：' + outDir);
} else {
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'pkcs1', format: 'pem' }, privateKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  publicKey = kp.publicKey;
  privateKey = kp.privateKey;
  fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });
  fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
  console.log('· 新生成 RSA-2048 密钥对 → public.key(0644,可入库) / private.pem(0600,绝不入库)');
}

/* 内层：AES-256-GCM 加密配置 JSON */
const cfg = { base_url: baseUrl, model: model, api_key: apiKey };
const sessionKey = crypto.randomBytes(32); /* AES-256 会话密钥 */
const iv = crypto.randomBytes(12);
const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
const plain = Buffer.from(JSON.stringify(cfg), 'utf8');
const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
const tag = cipher.getAuthTag(); /* 16B */
const blob = Buffer.concat([enc, tag]);

/* 外层：RSA 公钥加密会话密钥 */
const encKey = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, sessionKey);

/* 三行：base64(encKey)\nbase64(iv)\nbase64(cipher+tag) */
fs.writeFileSync(encPath, Buffer.from([encKey.toString('base64'), iv.toString('base64'), blob.toString('base64')].join('\n'), 'utf8'), { mode: 0o644 });
console.log('· 默认 LLM 配置已加密 → default.llm.enc（外层 ' + encKey.length + 'B + 内层 ' + blob.length + 'B）');
console.log('  加密配置（回显打码，不显真值）：base_url=' + mask(baseUrl) + ' model=' + model);
console.log('完成。入库 public.key + default.llm.enc；private.pem 留本机/部署环境，确认已在 .gitignore。');
function mask(s) { const v = String(s || ''); if (v.length <= 8) return '***'; return v.slice(0, 3) + '…' + v.slice(-2); }
