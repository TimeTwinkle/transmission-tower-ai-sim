/* 生成"扫描件"测试 PDF：1 页、无文字层、无内嵌 JPEG → 验证 OCR 兜底分支 */
const fs = require('fs');
const outPath = process.argv[2];
let body = '%PDF-1.4\n';
const objs = [
  '<</Type/Catalog/Pages 2 0 R>>',
  '<</Type/Pages/Kids[3 0 R]/Count 1>>',
  '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<>>>',
  '<</Length 4>>stream\nq Q\nendstream',
];
const realOffsets = [];
for (let i = 0; i < objs.length; i++) {
  body += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  realOffsets.push(body.indexOf(`${i + 1} 0 obj`));
}
const xrefPos = body.length;
let xref = 'xref\n0 5\n0000000000 65535 f \n';
for (let i = 0; i < 4; i++) xref += String(realOffsets[i]).padStart(10, '0') + ' 00000 n \n';
body += xref + `trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${xrefPos}\n%%EOF`;
fs.writeFileSync(outPath, body, 'utf8');
console.log('written', outPath, body.length, 'bytes');
