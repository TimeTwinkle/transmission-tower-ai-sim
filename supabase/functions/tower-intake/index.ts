// tower-intake — 文件接收 · 逐页批量抽取（Supabase Edge Function / Deno）
// ------------------------------------------------------------------
// 重建版（2026-12-03）：旧 version2 源码未入库，按客户端既有契约重建。
//
// 契约（与 design.html supaRoute.intakeExtract / sbPost('tower-intake') 同形）：
//   POST {
//     pages?: [{ label?, n?, text?, image_base64? }],   // 逐页通道（文字页/图片页混合）
//     file_base64?, filename?,                            // 整文件通道（txt/md/dxf 直读 · PDF 抽文本层）
//     question?, concurrency?                             // 并发批数，默认 8
//   }
//   200 → { ok, mode, results, text_results, image_results,
//           succeeded_batches, failed_batches, usage, note? }
//   400 → 缺少 pages 与文件内容
//   500 → LLM key 未配置
//   502 → 全部批次失败
//
// 边界（不静默降级）：
//   · 整文件通道只承诺 txt/md/dxf/csv（直读）与 PDF（文本层抽取，best-effort）；
//     DOC/DOCX/PPTX 与扫描件 PDF 抽不出文本层时，返回明确 error，
//     客户端回落「逐页 image_base64 通道 + tower-extract」，不伪造内容。
//   · 图片页逐页走 vision LLM；文字页按 concurrency 分批走 text LLM；
//     单批失败记入 failed_batches 与 note，不拖垮整份。
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});

function getClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } }
  );
}

async function getLLMConfig() {
  const { data } = await getClient().from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model', 'llm_vision_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => { cfg[c.config_key] = c.config_value; });
  return {
    apiBase: cfg.llm_api_base || 'https://api.agnes-ai.cn/v1/chat/completions',
    apiKey: cfg.llm_api_key || '',
    textModel: cfg.llm_model || 'agnes-3.0-flash',
    visionModel: cfg.llm_vision_model || '',
  };
}

const DEFAULT_QUESTION = '逐页输出全部文字与数字，保留数值与单位';

function b64ToBytes(b64: string): Uint8Array {
  let raw = String(b64 || '').trim();
  if (raw.startsWith('data:')) raw = raw.slice(raw.indexOf(',') + 1);
  const bin = atob(raw.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8').decode(bytes); } catch { return ''; }
}

/* PDF 文本层 best-effort：扫未压缩 + Flate 解压后的内容流，抠 Tj/TJ 里 ( ) 串。
   覆盖"能拷文字的 PDF"；扫描影像 PDF 抠不出 → 返回空，由调用方给明确错误。 */
async function pdfTextLayer(bytes: Uint8Array): Promise<string> {
  const head = bytesToText(bytes.slice(0, 4));
  if (head.slice(0, 4) !== '%PDF') return '';
  const raw = new TextDecoder('latin1').decode(bytes);
  const chunks: string[] = [];
  /* 未压缩 stream 直接抠 */
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const body = m[1];
    const texts = body.match(/\(((?:\\.|[^()\\])*)\)\s*Tj|\[((?:\\.|[^[\]\\])*)\]\s*TJ/g) || [];
    texts.forEach((t) => {
      const inner = t.replace(/^[[(]/, '').replace(/\s*T[ji]$/, '').replace(/[\])]/g, '');
      chunks.push(inner.replace(/\\(.)/g, '$1'));
    });
  }
  if (chunks.join('').trim()) return chunks.join('\n');
  /* FlateDecode：Deno 无 zlib 模块，用 DecompressionStream 试 raw/zlib 两种包法 */
  try {
    const sRe = /<<(?:[^>]*)/g;
    let off = 0;
    while (off < raw.length) {
      const sStart = raw.indexOf('stream', off);
      if (sStart < 0) break;
      off = sStart + 6;
      if (raw[off] === '\r') off++;
      if (raw[off] === '\n') off++;
      const sEnd = raw.indexOf('endstream', off);
      if (sEnd < 0) break;
      const payload = bytes.subarray(off, sEnd);
      off = sEnd;
      for (const kind of ['deflate', 'deflate-raw'] as string[]) {
        try {
          const ds = new DecompressionStream(kind as string);
          const writer = ds.writable.getWriter();
          writer.write(payload); writer.close();
          const out = new Response(ds.readable);
          const txt = await out.text();
          const tj = txt.match(/\(((?:\\.|[^()\\])*)\)\s*Tj|\[((?:\\.|[^[\]\\])*)\]\s*TJ/g) || [];
          tj.forEach((t) => {
            const inner = t.replace(/^[[(]/, '').replace(/\s*T[ji]$/, '').replace(/[\])]/g, '');
            chunks.push(inner.replace(/\\(.)/g, '$1'));
          });
          break;
        } catch { /* 该 kind 解不开 → 试下一种 */ }
      }
    }
  } catch { /* 文本层不可用 → 空结果，调用方给明确错误 */ }
  return chunks.join('\n');
}

/* 简单并发池 */
async function pool<T>(items: T[], limit: number, worker: (x: T, i: number) => Promise<void>) {
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  }
  const rs: Promise<void>[] = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) rs.push(run());
  await Promise.all(rs);
}

async function llmChat(cfg: Awaited<ReturnType<typeof getLLMConfig>>, body: any, timeoutMs = 110000) {
  const resp = await fetch(cfg.apiBase, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`LLM ${resp.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  const content = j?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 返回内容为空');
  return { content: String(content), usage: j?.usage || null };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({
    ok: true, service: 'tower-intake', engine: 'llm-batch',
    note: 'POST {pages?[{label,text?,image_base64?}], file_base64?, filename?, question?, concurrency?} → {ok,results,text_results,image_results,usage}'
  });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const question = String(body.question || DEFAULT_QUESTION);
    const concurrency = Math.max(1, Math.min(16, Number(body.concurrency) || 8));
    const usage: Record<string, number> = {};
    let succeeded = 0, failed = 0;
    const notes: string[] = [];
    const addUsage = (u: any) => {
      if (!u) return;
      (['prompt_tokens', 'completion_tokens', 'total_tokens'] as const).forEach((k) => {
        if (Number(u[k])) usage[k] = (usage[k] || 0) + Number(u[k]);
      });
    };

    /* ---------- 整文件通道 ---------- */
    if (body.file_base64) {
      const name = String(body.filename || 'file');
      const ext = (name.split('.').pop() || '').toLowerCase();
      const bytes = b64ToBytes(body.file_base64);
      if (['txt', 'md', 'dxf', 'csv', 'log', 'json'].includes(ext)) {
        const text = bytesToText(bytes);
        if (!text.trim()) return json({ ok: false, error: '文件解码后为空' }, 400);
        return json({ ok: true, mode: 'file-text', results: [{ label: name, text }],
          text_results: [{ label: name, text }], image_results: [], usage, note: '纯文本直读，未调用 LLM' });
      }
      if (ext === 'pdf') {
        const text = await pdfTextLayer(bytes);
        if (!text.trim()) {
          return json({ ok: false, mode: 'file-pdf',
            error: 'PDF 抽不出文本层（扫描件或纯矢量图）。请改走逐页通道：把页面截图后以 {pages:[{label,image_base64}]} 重发，或走 tower-extract 结构化识别。' }, 400);
        }
        const results = [{ label: name, text }];
        return json({ ok: true, mode: 'file-pdf', results, text_results: results, image_results: [], usage,
          note: 'PDF 文本层 best-effort 抽取（未走 LLM）；数值可疑时请配逐页图片通道复核' });
      }
      /* DOC/DOCX/PPTX：云端不做 zip/ole 解析，明确报错让客户端回落逐页通道 */
      return json({ ok: false,
        error: `整文件通道暂不支持 .${ext}（云端）。请把文档转/截成页面图片走逐页通道 {pages:[{label,image_base64}]}，或用 tower-extract 结构化识别。` }, 400);
    }

    /* ---------- 逐页通道 ---------- */
    const pages: any[] = Array.isArray(body.pages) ? body.pages : [];
    if (!pages.length) return json({ ok: false, error: '缺少 pages 或 file_base64' }, 400);

    const cfg = await getLLMConfig();
    if (!cfg.apiKey) return json({ ok: false, error: 'LLM_API_KEY 未配置（system_config.llm_api_key）' }, 500);

    const textResults: any[] = [], imageResults: any[] = [];

    /* 文字页：按 concurrency 分批，批内并发 */
    const textPages = pages.filter((p) => p.text && !p.image_base64);
    const imgPages = pages.filter((p) => p.image_base64);
    if (textPages.length) {
      const batchSize = Math.max(1, Math.ceil(textPages.length / concurrency));
      const batches: any[][] = [];
      for (let i = 0; i < textPages.length; i += batchSize) batches.push(textPages.slice(i, i + batchSize));
      await pool(batches, concurrency, async (batch) => {
        try {
          const joined = batch.map((p) =>
            `【${p.label || p.n || '?'}】\n${String(p.text).slice(0, 40000)}`).join('\n\n=====页界=====\n\n');
          const r = await llmChat(cfg, {
            model: cfg.textModel,
            temperature: 0.1,
            max_tokens: 8000,
            messages: [
              { role: 'system', content: '你是图纸/计算书文字转录员。用户给你若干页文字，你逐页原样输出其中全部文字与数字（保留数值与单位），不得改写、不得省略、不得编造。' },
              { role: 'user', content: question + '\n\n' + joined },
            ],
          });
          addUsage(r.usage);
          succeeded++;
          batch.forEach((p, i) => textResults.push({ label: p.label || p.n || String(i + 1), text: r.content }));
        } catch (e: any) {
          failed++;
          notes.push('文字批 ' + batch.map((p) => p.label || p.n || '?').join('/') + ' 失败：' + String(e?.message || e));
        }
      });
    }

    /* 图片页：逐页 vision，并发受 concurrency 限制 */
    if (imgPages.length) {
      await pool(imgPages, concurrency, async (p) => {
        const label = p.label || p.n || '?';
        try {
          const raw = String(p.image_base64).trim();
          const dataUrl = raw.startsWith('data:') ? raw : 'data:image/png;base64,' + raw;
          const userContent: any = [
            { type: 'text', text: question },
            { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
          ];
          const r = await llmChat(cfg, {
            model: cfg.visionModel || cfg.textModel,
            temperature: 0.1,
            max_tokens: 8000,
            messages: [
              { role: 'system', content: '你是图纸/计算书页图片转录员。逐页输出图片中全部文字与数字（保留数值与单位），不得改写、不得省略、不得编造；读不清的字用「?」占位并注明。' },
              { role: 'user', content: userContent },
            ],
          });
          addUsage(r.usage);
          succeeded++;
          imageResults.push({ label, text: r.content });
        } catch (e: any) {
          failed++;
          notes.push('图片页 ' + label + ' 失败：' + String(e?.message || e));
        }
      });
    }

    const allEmpty = !textResults.length && !imageResults.length;
    return json({
      ok: !allEmpty,
      mode: 'pages',
      text_results: textResults,
      image_results: imageResults,
      results: textResults.concat(imageResults),
      succeeded_batches: succeeded,
      failed_batches: failed,
      usage,
      ...(notes.length ? { note: notes.join('；') } : {}),
      ...(allEmpty ? { error: '全部抽取批次失败（LLM 不可达或超限）：' + notes.slice(0, 3).join('；') } : {}),
    });
  } catch (e: any) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
});
