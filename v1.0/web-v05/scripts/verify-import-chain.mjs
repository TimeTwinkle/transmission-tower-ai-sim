/* 实体导入全链路取证：真件 PDF / DOCX → 解析 → 云端 LLM 抽取 → 字段映射 → 图纸像素测量 → 包络 → 格构。
 * 直接 import 前端真实模块（extract.ts / drawing.ts / envelope.ts / buildLattice.ts），
 * 不复制链路逻辑。输出各环节量化指标 + 缺陷证据。
 * 用法：node scripts/verify-import-chain.mjs  （需要 dev server 5175 在跑） */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PDF = path.resolve(ROOT, '../single-source/original.pdf');
const DOCX = path.resolve(ROOT, '../single-source/original.docx');
const SECTION_LIST = ['1x1', '1x2', '2x2', '3x3'];

const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});

const result = { pdf: null, docx: null, consoleErrors: [] };
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => result.consoleErrors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|404/.test(m.text())) result.consoleErrors.push(m.text());
  });

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  /* 主世界注入：拉进真实模块图（与 App 同一份实例，Vite 缓存共享） */
  await page.addScriptTag({
    content: `
      window.__modPromise = (async () => ({
        extract: await import('/src/services/extract.ts'),
        drawing: await import('/src/services/drawing.ts'),
        envelope: await import('/src/model/envelope.ts'),
        lattice: await import('/src/model/buildLattice.ts'),
      }))();
    `,
  });
  await page.evaluate(async () => { await window.__modPromise; return { ready: true }; });

  const runOne = async (name, filePath, mime) => {
    /* 把文件送进页面：base64 传进去，在页面里 new File 走真实模块 */
    const b64 = fs.readFileSync(filePath).toString('base64');
    return page.evaluate(async ([b64Str, fname, mime], list) => {
      const bytes = Uint8Array.from(atob(b64Str), (c) => c.charCodeAt(0));
      const file = new File([bytes], fname, { type: mime });
      const M = await window.__modPromise;
      const out = { file: fname };

      /* ① 解析 */
      const t0 = performance.now();
      const doc = await M.extract.parseFile(file);
      out.parse = {
        ms: Math.round(performance.now() - t0),
        kind: doc.kind,
        pages: doc.pages,
        textLen: doc.text.length,
        nImagesSent: doc.images.length,
        allPages: doc.allPages?.length,
        emptyText: doc.text.length === 0,
        note: doc.note,
      };

      /* ② 云端抽取（计时 + 错误原样记录） */
      const t1 = performance.now();
      const res = await M.extract.runExtract(doc);
      out.extract = {
        ms: Math.round(performance.now() - t1),
        ok: res.ok,
        error: res.error,
        schema: res.schema_version,
        nDesign: Object.keys(res.design_init || {}).length,
        nMaterial: Object.keys(res.material || {}).length,
        nLoads: (res.load_cases || []).length,
        nEvidence: (res.evidence || []).length,
        unresolved: res.unresolved,
        model: res.meta?.model,
      };

      /* ③ 字段映射（采用/缺失/拒绝 计数 + 逐字段） */
      const mapped = M.extract.mapExtraction(res, list);
      out.mapped = {
        adopted: mapped.fields.filter((f) => f.status === 'adopted').length,
        missing: mapped.fields.filter((f) => f.status === 'missing').length,
        rejected: mapped.fields.filter((f) => f.status === 'rejected').length,
        vars: mapped.vars,
        material: mapped.material,
        loads: mapped.loads,
        missingKeys: mapped.fields.filter((f) => f.status !== 'adopted').map((f) => `${f.key}(${f.status})`),
      };

      /* ④ 图纸像素测量（仅 PDF 有 allPages） */
      if (doc.allPages?.length) {
        const di = res.design_init || {};
        const anchorH = Number(di.tower_height_mm) || null;
        const anchorB = Number(di.base_width_mm) || null;
        const t2 = performance.now();
        const r = await M.drawing.findDrawingPage(doc.allPages, anchorH, anchorB);
        out.drawing = r
          ? {
              ms: Math.round(performance.now() - t2),
              page: r.best.page,
              mm: r.best.mm,
              ratios: r.best.ratios,
              scaleXY: r.best.scaleXY,
              anchor: r.best.anchor,
              perPage: r.all.map((p) => `${p.page}:${p.ok ? p.score : 0}`),
            }
          : { ms: Math.round(performance.now() - t2), found: false, perPage: null };
        /* 无锚定情形：只有图、没有文字值时能否测出 mm */
        const r2 = await M.drawing.findDrawingPage(doc.allPages, null, null);
        out.drawingNoAnchor = r2 ? { page: r2.best.page, mm: r2.best.mm } : null;
      }

      /* ⑤ 包络 + 格构（纯文档包络；图纸合并后的形态见 Workbench adoptDrawing，本取证只看文档侧） */
      const env = M.envelope.envelopeFromExtraction(res, null);
      out.envelope = {
        ready: M.envelope.isEnvelopeReady(env),
        heightMm: env.heightMm, baseHalfMm: env.baseHalfMm, topHalfMm: env.topHalfMm,
        armZmm: env.armZmm, armHalfMm: env.armHalfMm, armHeightMm: env.armHeightMm,
        levels: env.levels, section: env.section,
        source: env.source, warnings: env.warnings,
      };
      if (M.envelope.isEnvelopeReady(env)) {
        const model = M.lattice.buildLattice(env, env.section || '2x2');
        out.model = { nodes: model.nodes.length, bars: model.bars.length,
          fixed: model.nodes.filter((n) => n.fixed).length, hang: model.nodes.filter((n) => n.hang).length };
      } else {
        out.model = null;
      }
      return out;
    }, [b64, path.basename(filePath), mime], SECTION_LIST, { timeout: 300000 });
  };

  result.pdf = await runOne('pdf', PDF, 'application/pdf');
  result.docx = await runOne('docx', DOCX, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
} catch (e) {
  result.error = String((e && e.stack) || e);
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.error ? 1 : 0);
