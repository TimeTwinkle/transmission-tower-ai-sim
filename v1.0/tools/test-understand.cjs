/* understand.js 逻辑自测：tower-extract 契约 → modelSVG/nodeTable/barTable/show */
'use strict';
// 模拟浏览器全局
global.window = global;
global.document = {
  createElement: () => ({ style: {}, appendChild() {} }),
  head: { appendChild() {} },
  body: { appendChild() {} },
  getElementById: () => null,
};
global.pdfjsLib = undefined;

// IIFE 里用到 btoa（toB64）— 提供 Node 版
global.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
global.TextDecoder = TextDecoder;
global.Response = undefined;

require('../single-source/understand.js');
const TU = global.TU;
if (!TU) { console.error('FAIL: window.TU 未导出'); process.exit(1); }

/* tower-extract 契约样例 */
const d = {
  model: {
    nodes: [
      { id: 'N1', x: 0, y: 0, z: 0 }, { id: 'N2', x: 1000, y: 0, z: 0 },
      { id: 'N3', x: 500, y: 0, z: 2000 }, { id: 'N4', x: 500, y: 800, z: 4000 },
    ],
    bars: [
      { n1: 'N1', n2: 'N3', section_id: '3x3' },
      { n1: 'N2', n2: 'N3', section_id: '3x3' },
      { n1: 'N3', n2: 'N4', section_id: '2x2' },
    ],
    fixed_nodes: ['N1', 'N2'],
  },
  data: {
    doc_type: 'tower_design_calc',
    summary: '测试塔',
    evidence: [{ field: 'design_init.tower_height_mm', value: 6000, raw: '塔高6000', line: null }],
    unresolved: ['design_init.taper_ratio'],
    boundary: '节点坐标由结构拓扑推断生成',
  },
  image_count: 1,
  source: 'cloud',
};

/* barSet 契约映射：n1/n2 → a/b */
// barSet 是内部函数，通过 barTable 输出验证
const bt = TU.barTable(d.model);
if (bt.indexOf('N1 → N3') < 0) { console.error('FAIL: barTable n1/n2 映射错：', bt.slice(0, 200)); process.exit(1); }
if (bt.indexOf('3x3') < 0) { console.error('FAIL: barTable section_id 未映射'); process.exit(1); }
const nt = TU.nodeTable(d.model);
if (nt.indexOf('固定') < 0) { console.error('FAIL: nodeTable 未渲染固定标记'); process.exit(1); }
const svg = TU.modelSVG(d.model);
if (!svg.startsWith('<svg') || svg.indexOf('<line') < 0 || svg.indexOf('<circle') < 0) {
  console.error('FAIL: modelSVG 无图形元素', svg.slice(0, 120)); process.exit(1);
}
if (svg.split('<line').length - 1 !== 3) { console.error('FAIL: modelSVG 杆件数 ≠ 3'); process.exit(1); }
/* 空模型降级 */
const empty = TU.modelSVG(null);
if (empty.indexOf('未返回几何模型') < 0) { console.error('FAIL: 空模型未降级'); process.exit(1); }
/* esc */
if (TU.esc('<script>') !== '&lt;script&gt;') { console.error('FAIL: esc'); process.exit(1); }

console.log('PASS: TU 导出 =', Object.keys(TU).join(', '));
console.log('PASS: barTable n1/n2/section 映射 · 固定标记 · SVG 3 杆 4 节点 · 空模型降级 · esc');
