/* 疑点取证：PDF 各页黄色像素明细 + DOCX word/media 清单 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';
import JSZip from 'jszip';

const ROOT = path.resolve(import.meta.dirname, '..');
const PDF = path.resolve(ROOT, '../server/data/cases/hehai-2026-tower/original.pdf');
const DOCX = path.resolve(ROOT, '../server/data/cases/hehai-2026-tower/original.docx');

/* ---------- DOCX media 清单 ---------- */
const zip = await JSZip.loadAsync(fs.readFileSync(DOCX));
const mediaPaths = Object.keys(zip.files).filter((p) => /^word\/media\/[^/]+\.(png|jpe?g|gif|bmp)$/i.test(p));
const mediaInfo = [];
for (const p of mediaPaths) {
  const b64 = await zip.file(p).async('base64');
  const buf = Buffer.from(b64, 'base64');
  let w = 0, h = 0;
  if (buf.slice(1, 4).toString('ascii') === 'PNG') {
    w = buf.readUInt32BE(16); h = buf.readUInt32BE(20);
  } else if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off += 1; continue; }
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        h = buf.readUInt16BE(off + 5); w = buf.readUInt16BE(off + 7); break;
      }
      off += 2 + len;
    }
  }
  mediaInfo.push({ name: p.replace('word/media/', ''), px: w ? `${w}x${h}` : '?', sizeKB: Math.round(buf.length / 1024) });
}
console.log(`== DOCX 内嵌图 ${mediaInfo.length} 张（按大小降序，前 8） ==`);
console.log(mediaInfo.sort((a, b) => b.sizeKB - a.sizeKB).slice(0, 8).map((m) => `${m.name}  ${m.px}  ${m.sizeKB}KB`).join('\n'));

/* ---------- PDF 各页黄色像素明细 ---------- */
const b64 = fs.readFileSync(PDF).toString('base64');
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
await page.addScriptTag({
  content: `
    window.__modPromise = (async () => ({
      extract: await import('/src/services/extract.ts'),
      drawing: await import('/src/services/drawing.ts'),
    }))();
  `,
});
await page.evaluate(async () => { await window.__modPromise; return { ready: true }; });

const detail = await page.evaluate(async ([b64Str]) => {
  const bytes = Uint8Array.from(atob(b64Str), (c) => c.charCodeAt(0));
  const file = new File([bytes], 'original.pdf');
  const M = await window.__modPromise;
  const doc = await M.extract.parseFile(file);
  const out = [];
  for (const p of doc.allPages) {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = p.url; });
    const { data } = M.drawing.imageToData(img, 900);
    let yellow = 0;
    for (let i = 0; i < data.data.length; i += 4) {
      const R = data.data[i], G = data.data[i + 1], B = data.data[i + 2];
      if (R > 135 && G > 135 && B < 115 && Math.abs(R - G) < 80 && R + G > 2.4 * B) yellow += 1;
    }
    out.push({ page: p.no, yellowPx: yellow, textLen: p.textLen });
  }
  return out;
}, [b64], { timeout: 120000 });

console.log('\n== PDF 逐页黄色像素 ==');
console.log(detail.map((d) => `第 ${d.page} 页: 黄 ${d.yellowPx} · 文字 ${d.textLen} 字`).join('\n'));

/* 对高分页 10/11 做连通域分析，看黄块是什么 */
const comps = await page.evaluate(async ([b64Str]) => {
  const bytes = Uint8Array.from(atob(b64Str), (c) => c.charCodeAt(0));
  const file = new File([bytes], 'original.pdf');
  const M = await window.__modPromise;
  const doc = await M.extract.parseFile(file);
  const res = [];
  for (const no of [6, 10, 11]) {
    const p = doc.allPages.find((x) => x.no === no);
    const img = new Image();
    await new Promise((res2, rej) => { img.onload = res2; img.onerror = rej; img.src = p.url; });
    const { data } = M.drawing.imageToData(img, 900);
    const m = M.drawing.analyzePage(data, no, 600, 200);
    res.push({ page: no, ok: !!m, score: m?.score ?? 0, mm: m?.mm ?? null, boxes: m?.boxes ?? null,
      ratios: m?.ratios ?? null });
  }
  return res;
}, [b64], { timeout: 120000 });
console.log('\n== 第 6/10/11 页连通域 ==');
console.log(JSON.stringify(comps, null, 2));

await browser.close();
