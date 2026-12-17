/* 计算书 Word（.docx）生成：对齐 report.ts 八段正文，交付格式对齐参考交付包（calc_book.docx）。
 * 图片证据走 docx ImageRun（base64 → Uint8Array），自包含可离线打开。
 * 2026-12-18：带当前云图（连续色标 + 图例 + 真实 min/mid/max）、判据总览/归组、结果出处（内核指纹/通道/时间）。 */
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell,
  ImageRun, WidthType, AlignmentType, BorderStyle,
} from 'docx';
import type { ReportInput } from './report';
import type { Model } from '../model/types';
import type { SimResult } from './kernel';
import { COLOR_STOPS, heat, tToValue, valueToT } from '../model/color';
import { fmtDisp, fmtFixed, fmtForce, fmtLen, fmtRatio, fmtStress } from '../model/format';

const cell = (t: string, opts?: { bold?: boolean; head?: boolean }) =>
  new TableCell({
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: [new Paragraph({
      children: [new TextRun({ text: t, bold: !!opts?.bold || !!opts?.head, size: opts?.head ? 17 : 19, color: opts?.head ? '6B7280' : undefined })],
    })],
  });

const row = (cells: string[], head = false) =>
  new TableRow({ children: cells.map((c) => cell(c, { head })) });

function numTable(rows: string[][]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB' },
      left: { style: BorderStyle.NONE }, right: { style: BorderStyle.NONE },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'E5E7EB' },
      insideVertical: { style: BorderStyle.NONE },
    },
    rows: [row(rows[0], true), ...rows.slice(1).map((r) => row(r))],
  });
}

function h2(t: string) {
  return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: t, bold: true, size: 24, color: '1F4E79' })] });
}
function p(t: string, opts?: { gray?: boolean; mono?: boolean; bold?: boolean; size?: number }) {
  return new Paragraph({
    spacing: { after: 80 },
    children: [new TextRun({ text: t, size: opts?.size || 19, bold: opts?.bold, color: opts?.gray ? '8A94A6' : undefined, font: opts?.mono ? 'Consolas' : undefined })],
  });
}
function head(t: string) {
  return new Paragraph({ spacing: { before: 80, after: 40 }, children: [new TextRun({ text: t, size: 20, bold: true, color: '374151' })] });
}

async function dataUrlToUint8(dataUrl: string): Promise<Uint8Array> {
  const b64 = dataUrl.split(',')[1] || '';
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
  return u8;
}

/* 图片证据段落：等比缩放到宽 440px */
async function imageBlocks(images: Array<{ label: string; dataUrl: string; note?: string; w?: number; h?: number }>): Promise<Paragraph[]> {
  const out: Paragraph[] = [];
  for (const img of images) {
    const u8 = await dataUrlToUint8(img.dataUrl);
    const w = 460;
    const h = img.w && img.h ? Math.round((w * img.h) / img.w) : 300;
    out.push(new Paragraph({
      spacing: { before: 120, after: 40 },
      alignment: AlignmentType.CENTER,
      children: [new ImageRun({
        data: u8,
        type: img.dataUrl.includes('image/png') ? 'png' : 'jpg',
        transformation: { width: w, height: h },
      })],
    }));
    out.push(p(`图：${img.label}`, { gray: true, size: 17 }));
    if (img.note) out.push(p(img.note, { gray: true, size: 16 }));
  }
  return out;
}

/* ---------- 当前云图（浏览器 canvas 2D，与三维画布同一套色标/曲线/真实值） ---------- */
const FIELD_META: Record<string, { label: string; unit: string; kind: 'node' | 'bar'; curve: 'linear' | 'sqrt' }> = {
  disp_mag: { label: '位移合量', unit: 'mm', kind: 'node', curve: 'sqrt' },
  disp_ux: { label: 'X 向位移', unit: 'mm', kind: 'node', curve: 'linear' },
  disp_uy: { label: 'Y 向位移', unit: 'mm', kind: 'node', curve: 'linear' },
  disp_uz: { label: 'Z 向位移', unit: 'mm', kind: 'node', curve: 'linear' },
  axial: { label: '杆件轴力', unit: 'N', kind: 'bar', curve: 'linear' },
  stress: { label: '杆件应力', unit: 'MPa', kind: 'bar', curve: 'sqrt' },
};

function fmtTick(v: number): string {
  return Math.abs(v) >= 100 ? fmtLen(v) : fmtFixed(v, 3);
}

function makeCloudMap(
  model: Model,
  sim: SimResult | null,
  field: string | undefined,
  deformScale: number | undefined,
): { dataUrl: string; label: string; note: string; w: number; h: number } | null {
  if (!sim?.nodes?.length || !model.nodes.length || typeof document === 'undefined') return null;
  const fkey = field && FIELD_META[field] ? field : 'disp_mag';
  const meta = FIELD_META[fkey];
  const nodeVal = new Map<string, number>();
  const barVal = new Map<string, number>();
  const raw: number[] = [];
  if (meta.kind === 'node') {
    for (const n of sim.nodes || []) {
      const v = fkey === 'disp_ux' ? (n.ux ?? 0) : fkey === 'disp_uy' ? (n.uy ?? 0) : fkey === 'disp_uz' ? (n.uz ?? 0) : (n.mag ?? 0);
      nodeVal.set(String(n.id), v);
      raw.push(v);
    }
  } else {
    for (const b of sim.bars || []) {
      const v = fkey === 'axial' ? (b.N_N ?? 0) : (b.stress_MPa ?? 0);
      barVal.set(String(b.id), v);
      raw.push(v);
    }
  }
  if (!raw.length) return null;
  let min = Math.min(...raw);
  const max = Math.max(...raw);
  if (fkey === 'disp_mag') min = 0;
  const range = { min, max };
  const scale = deformScale && deformScale > 0 ? deformScale : 0;

  const simNodeById = new Map((sim.nodes || []).map((n) => [String(n.id), n]));
  const pos = new Map<string, { x: number; y: number; z: number }>();
  for (const n of model.nodes) {
    const sn = simNodeById.get(String(n.id));
    pos.set(String(n.id), {
      x: n.x + (sn?.ux ?? 0) * scale,
      y: n.y + (sn?.uy ?? 0) * scale,
      z: n.z + (sn?.uz ?? 0) * scale,
    });
  }
  /* 轴测近似投影：x/y 水平展开，z 竖直；仅用于计算书图件 */
  const proj = (q: { x: number; y: number; z: number }) => ({ x: q.x - q.y * 0.55, y: q.z + q.y * 0.20 });
  const pts = Array.from(pos.values()).map(proj);
  const minX = Math.min(...pts.map((q) => q.x));
  const maxX = Math.max(...pts.map((q) => q.x));
  const minZ = Math.min(...pts.map((q) => q.y));
  const maxZ = Math.max(...pts.map((q) => q.y));
  const spanX = Math.max(maxX - minX, 1);
  const spanZ = Math.max(maxZ - minZ, 1);

  const W = 1600, H = 1040;
  const padL = 90, padR = 90, padT = 96, padB = 200;
  const availW = W - padL - padR;
  const availH = H - padT - padB;
  const fit = Math.min(availW / spanX, availH / spanZ);
  const usedW = spanX * fit;
  const usedH = spanZ * fit;
  const ox = padL + (availW - usedW) / 2;
  const oy = padT + (availH - usedH) / 2;
  const px = (q: { x: number; y: number }) => ox + (q.x - minX) * fit;
  const py = (q: { x: number; y: number }) => H - padB - (q.y - minZ) * fit + (availH - usedH) / 2;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  /* 标题 */
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 34px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`${meta.label}云图`, padL, 52);
  ctx.fillStyle = '#6b7280';
  ctx.font = '19px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`真实范围 ${fmtTick(min)} – ${fmtTick(max)} ${meta.unit}${meta.curve === 'sqrt' ? ' · 色标 √ 拉伸（刻度为真实值）' : ''}${scale > 0 ? ` · 变形显示放大 ×${scale >= 10 ? scale.toFixed(0) : scale.toFixed(1)}` : ''}`, padL, 82);

  /* 杆件（管状感：深色描边 + 连续色标填充） */
  const modelNodeById = new Map(model.nodes.map((n) => [String(n.id), n]));
  const simBarById = new Map((sim.bars || []).map((b) => [String(b.id), b]));
  for (const b of model.bars) {
    const n1 = modelNodeById.get(String(b.n1));
    const n2 = modelNodeById.get(String(b.n2));
    if (!n1 || !n2) continue;
    const q1 = proj(pos.get(String(b.n1)) || { x: n1.x, y: n1.y, z: n1.z });
    const q2 = proj(pos.get(String(b.n2)) || { x: n2.x, y: n2.y, z: n2.z });
    let v: number | undefined;
    if (meta.kind === 'bar') {
      v = barVal.get(String(b.id));
    } else {
      const a = nodeVal.get(String(b.n1));
      const c = nodeVal.get(String(b.n2));
      if (a != null && c != null) v = (a + c) / 2;
      else if (a != null) v = a;
      else if (c != null) v = c;
    }
    if (v == null) v = 0;
    const t = valueToT(v, range, meta.curve);
    const col = heat(t);
    const thin = b.group === 'brace' || b.group === 'ring';
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.lineWidth = thin ? 5 : 8;
    ctx.beginPath();
    ctx.moveTo(px(q1), py(q1));
    ctx.lineTo(px(q2), py(q2));
    ctx.stroke();
    /* 轻微高光，模拟管状明暗 */
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = thin ? 1.5 : 2.2;
    ctx.beginPath();
    ctx.moveTo(px(q1) - 1, py(q1) - 1);
    ctx.lineTo(px(q2) - 1, py(q2) - 1);
    ctx.stroke();
  }
  /* 节点 */
  for (const n of model.nodes) {
    const q = proj(pos.get(String(n.id)) || { x: n.x, y: n.y, z: n.z });
    const v = meta.kind === 'node' ? nodeVal.get(String(n.id)) : undefined;
    ctx.fillStyle = v != null ? heat(valueToT(v, range, meta.curve)) : '#64748b';
    ctx.beginPath();
    ctx.arc(px(q), py(q), 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  /* 图例 */
  const lx = padL, ly = H - 148, lw = 560, lh = 18;
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(lx - 24, ly - 52, W - padL - padR + 48, 132, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`${meta.label}（${meta.unit}）`, lx, ly - 18);
  const grad = ctx.createLinearGradient(lx, 0, lx + lw, 0);
  for (const s of COLOR_STOPS) grad.addColorStop(s.t, s.hex);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(lx, ly, lw, lh, 9);
  ctx.fill();
  const midVal = tToValue(0.5, range, meta.curve);
  ctx.fillStyle = '#374151';
  ctx.font = '18px Consolas, monospace';
  ctx.fillText(fmtTick(range.min), lx, ly + lh + 24);
  ctx.textAlign = 'center';
  ctx.fillText(fmtTick(midVal), lx + lw / 2, ly + lh + 24);
  ctx.textAlign = 'right';
  ctx.fillText(fmtTick(range.max), lx + lw, ly + lh + 24);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = '17px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`色标${meta.curve === 'sqrt' ? ' √ 拉伸' : ' 线性'} · 刻度为真实值 · 最大值 ${fmtTick(range.max)} ${meta.unit}${scale > 0 ? ` · 变形放大 ×${scale >= 10 ? scale.toFixed(0) : scale.toFixed(1)}（不改模型坐标）` : ''}`, lx, ly + lh + 52);

  const dataUrl = canvas.toDataURL('image/png');
  const label = `${meta.label}云图（含色标图例与真实 min/mid/max）`;
  const note = `分量 ${meta.label}（${meta.unit}）· 真实范围 ${fmtTick(range.min)} / ${fmtTick(midVal)} / ${fmtTick(range.max)} ${meta.unit} · 色标${meta.curve === 'sqrt' ? ' √ 拉伸（刻度为真实值）' : ' 线性'}${scale > 0 ? ` · 变形显示放大 ×${scale >= 10 ? scale.toFixed(0) : scale.toFixed(1)}（不改模型坐标）` : ''}`;
  return { dataUrl, label, note, w: W, h: H };
}

export async function buildReportDocx(input: ReportInput): Promise<Blob> {
  const {
    vars, material, loads, model, sim, solve, fields = [], sourceName, title,
    loadCases = [], requirement, field, deformScale, provenance,
  } = input;
  const children: Array<Paragraph | Table> = [];
  const prov = provenance || sim?.provenance || solve?.provenance || {};
  const now = new Date().toLocaleString('zh-CN');
  const channel = solve?.via || sim?.via || prov.channel || '—';
  const criteria = solve?.criteria || [];
  const decided = criteria.filter((c) => c.pass === true || c.pass === false);
  const undecided = criteria.filter((c) => c.pass !== true && c.pass !== false);
  const nPass = decided.filter((c) => c.pass === true).length;
  const nFail = decided.filter((c) => c.pass === false).length;
  const cloud = makeCloudMap(model, sim, field, deformScale);

  /* 封面标题 */
  children.push(
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new TextRun({ text: title || '输电塔设计计算书', bold: true, size: 34, color: '1F4E79' })] }),
    new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { after: 160 },
      children: [new TextRun({ text: `生成时间：${now} · 来源：${sourceName || '未上传计算书'} · 工况：左 ${loads.kgLeft} / 右 ${loads.kgRight} kg`, size: 17, color: '6B7280' })],
    }),
  );

  /* 摘要 */
  children.push(head('结果摘要'));
  children.push(numTable([
    ['最大位移', '最大应力', '判据结论', '结果通道'],
    [
      `${fmtDisp(sim?.max_disp_mm)} mm`,
      `${fmtStress(sim?.max_stress_MPa)} MPa`,
      criteria.length ? `通过 ${nPass} · 未过 ${nFail} · 不可判定 ${undecided.length}` : '—',
      channel,
    ],
  ]));
  children.push(p(`内核指纹：${prov.kernel_sha || '—'} · 计算时间：${prov.computed_at || '—'}`, { gray: true, mono: true, size: 16 }));

  if (requirement) {
    children.push(h2('〇、任务要求'));
    children.push(p(requirement));
  }

  children.push(h2('一、设计参数'));
  children.push(numTable([
    ['参数', '取值', '参数', '取值'],
    ['收分比', `${vars.taper_ratio}`, '横担悬挑', `${vars.arm_overhang_mm} mm`],
    ['横担构造高', `${vars.arm_height_mm} mm`, '截面', `${vars.section_id}`],
    ['柱脚螺钉', `${vars.screw_count}`, '实算工况', `左 ${loads.kgLeft} / 右 ${loads.kgRight} kg`],
    ['弹性模量 E', `${material.E_GPa} GPa`, '密度 ρ', `${material.density_g_cm3} g/cm³`],
    ['顺纹抗拉', `${material.tensile_MPa} MPa`, '顺纹抗压', `${material.compressive_MPa} MPa`],
  ]));

  children.push(h2('二、荷载组合'));
  const loadRows = loadCases.length
    ? loadCases.map((l) => [l.label, `${l.totalKg}`, l.dist, l.note || ''])
    : [['本次实算', `${loads.kgLeft + loads.kgRight}`, `左 ${loads.kgLeft} / 右 ${loads.kgRight} kg`, '控制工况']];
  children.push(numTable([['工况', '总重 kg', '分布', '备注'], ...loadRows]));

  children.push(h2('三、抽取证据（原文 → 采用）'));
  if (fields.length) {
    children.push(numTable([
      ['字段', '采用值', '原文证据', '状态'],
      ...fields.map((f) => [f.label, String(f.value ?? '—'), String(f.raw ?? '—'), f.status === 'adopted' ? '采用' : f.status === 'rejected' ? '需人工' : '未读出']),
    ]));
  } else {
    children.push(p('本次未上传计算书或未传入抽取证据；未列示的字段不得当作已核实。', { gray: true }));
  }

  children.push(h2('四、结构模型'));
  const fixedN = model.nodes.filter((n) => n.fixed).length;
  const hangN = model.nodes.filter((n) => n.hang).length;
  children.push(p(`节点 ${model.nodes.length}（柱脚 ${fixedN} · 挂点 ${hangN}）· 杆件 ${model.bars.length}`, { mono: true }));
  const byId = new Map(model.bars.map((b) => [String(b.id), b]));
  const groupAgg = new Map<string, { n: number; maxN: number; maxAbsS: number; maxL: number }>();
  for (const sb of sim?.bars ?? []) {
    const g = byId.get(String(sb.id))?.group || sb.group || 'other';
    const cur = groupAgg.get(g) || { n: 0, maxN: 0, maxAbsS: 0, maxL: 0 };
    cur.n += 1;
    cur.maxN = Math.max(cur.maxN, Math.abs(sb.N_N ?? 0));
    cur.maxAbsS = Math.max(cur.maxAbsS, Math.abs(sb.stress_MPa ?? 0));
    cur.maxL = Math.max(cur.maxL, sb.L_mm ?? 0);
    groupAgg.set(g, cur);
  }
  const grpRows = Array.from(groupAgg.entries()).sort((a, b) => b[1].maxAbsS - a[1].maxAbsS)
    .map(([g, a]) => [g, `${a.n}`, fmtForce(a.maxN), fmtStress(a.maxAbsS), fmtLen(a.maxL)]);
  if (grpRows.length) children.push(numTable([['分组', '根数', '|N| 最大 N', 'σ 最大 MPa', '杆长 mm'], ...grpRows]));

  children.push(h2('五、求解结果与云图'));
  if (cloud) {
    children.push(...(await imageBlocks([{ label: cloud.label, dataUrl: cloud.dataUrl, note: cloud.note, w: cloud.w, h: cloud.h }])));
  } else {
    children.push(p('本次无可用节点/杆件实算结果，未生成云图（不编造图件）。', { gray: true }));
  }
  children.push(numTable([
    ['指标', '数值', '指标', '数值'],
    ['最大位移', `${fmtDisp(sim?.max_disp_mm)} mm`, '最大应力', `${fmtStress(sim?.max_stress_MPa)} MPa`],
    ['顶部侧移', `${fmtDisp(solve?.responses?.top_sway_mm)} mm`, '破坏顺序', (solve?.meta?.failure_sequence || []).join(' → ') || '未触发'],
  ]));
  const topBars = (sim?.bars ?? []).filter((b) => byId.has(String(b.id)))
    .sort((a, b) => Math.abs(b.stress_MPa ?? 0) - Math.abs(a.stress_MPa ?? 0)).slice(0, 10)
    .map((b) => [String(b.id), byId.get(String(b.id))?.group || '—', byId.get(String(b.id))?.section || '—', fmtLen(b.L_mm), fmtForce(b.N_N), fmtStress(b.stress_MPa)]);
  if (topBars.length) {
    children.push(head('杆件内力（按 |σ| 排序 Top 10）'));
    children.push(numTable([['杆件', '分组', '截面', 'L mm', 'N N', 'σ MPa'], ...topBars]));
  }

  children.push(h2('六、判据结论'));
  if (criteria.length) {
    children.push(numTable([
      ['通过', '未过', '不可判定'],
      [`${nPass}`, `${nFail}`, `${undecided.length}`],
    ]));
    if (decided.length) {
      children.push(numTable([
        ['编号', '判据', '计算值', '限值', '比值 R', '结论'],
        ...decided.map((c) => [
          c.id, c.name || c.mechanism || '—',
          c.value != null ? String(c.value) : '—',
          c.limit != null ? String(c.limit) : '—',
          fmtRatio(c.ratio),
          c.pass === false ? '未通过' : '通过',
        ]),
      ]));
    }
    if (undecided.length) {
      children.push(head(`不可判定 ${undecided.length} 项（不构成结论）`));
      children.push(p(undecided.map((c) => `${c.id} ${c.name || c.mechanism || ''}`).join('、')));
      children.push(p('这类判据需要试验或材料数据，本次实算无法给出结论；不按通过处理。', { gray: true }));
    }
    children.push(p(`判定口径：R ≤ 1 通过、R > 1 未通过；缺输入时标「不可判定」，不按通过处理。破坏顺序：${(solve?.meta?.failure_sequence || []).join(' → ') || '未触发'}。`, { gray: true, size: 17 }));
  } else {
    children.push(p('无判据结果（求解未返回 criteria）。', { gray: true }));
  }

  children.push(h2('七、材料用量核对'));
  const secCount = new Map<string, number>();
  model.bars.forEach((b) => secCount.set(b.section || '—', (secCount.get(b.section || '—') || 0) + 1));
  const matRows = Array.from(secCount.entries()).map(([s, n]) => [s, `${n}`]);
  children.push(numTable([['截面', '用量（根）'], ...matRows]));
  children.push(p('用量须对照赛题表 1 各截面发放上限；超限即不可制作，属硬约束。', { gray: true }));

  children.push(h2('八、结果出处与边界'));
  children.push(numTable([
    ['项目', '值'],
    ['内核指纹（sha256）', prov.kernel_sha || '—'],
    ['内核文件', prov.kernel_file || 'server/kernel/engine.js'],
    ['计算通道', channel],
    ['计算时间', prov.computed_at || '—'],
    ['服务 / 版本', prov.service || '—'],
    ['复现入口', 'POST /api/report/docx · POST /api/solve · 本地 Node 内核'],
  ]));
  children.push(p('判据阈值中标注「建模假定」的条目待材料 / 节点试验标定；材料为参考值，未做实物标定。', { gray: true }));
  children.push(p('证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定的部分不构成验算结论；本计算书不承诺任何分数、名次或评审结论。', { gray: true }));
  children.push(p('云图由当前实算节点/杆件真实值生成，色标与三维画布同源；图例刻度为真实值，√ 拉伸已在图中标注，不改变数值范围。', { gray: true }));

  if ((input.images || []).length) {
    children.push(h2('附图、图件证据'));
    children.push(...(await imageBlocks(input.images || [])));
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: { ascii: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 19 } } } },
    sections: [{ children }],
  });
  /* Packer.toBuffer 是 Node-only；浏览器侧用 toBlob */
  return Packer.toBlob(doc);
}

export async function downloadReportDocx(input: ReportInput) {
  const blob = await buildReportDocx(input);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tower-report-${Date.now()}.docx`;
  a.click();
  URL.revokeObjectURL(a.href);
}
