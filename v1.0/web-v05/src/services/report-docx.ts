/* 计算书 Word（.docx）生成：对齐 report.ts 八段正文，交付格式对齐参考交付包（calc_book.docx）。
 * 图片证据走 docx ImageRun（base64 → Uint8Array），自包含可离线打开。 */
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell,
  ImageRun, WidthType, AlignmentType, BorderStyle,
} from 'docx';
import type { ReportInput } from './report';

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
  return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 }, children: [new TextRun({ text: t, bold: true, size: 24 })] });
}
function p(t: string, opts?: { gray?: boolean; mono?: boolean }) {
  return new Paragraph({
    spacing: { after: 80 },
    children: [new TextRun({ text: t, size: 19, color: opts?.gray ? '8A94A6' : undefined, font: opts?.mono ? 'Consolas' : undefined })],
  });
}
function head(t: string) {
  return new Paragraph({ children: [new TextRun({ text: t, size: 20, color: '6B7280' })], spacing: { after: 60 } });
}

async function dataUrlToUint8(dataUrl: string): Promise<Uint8Array> {
  const b64 = dataUrl.split(',')[1] || '';
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
  return u8;
}

/* 图片证据段落：等比缩放到宽 440px */
async function imageBlocks(input: ReportInput): Promise<Paragraph[]> {
  const out: Paragraph[] = [];
  for (const img of input.images || []) {
    const u8 = await dataUrlToUint8(img.dataUrl);
    const w = 440;
    const h = img.w && img.h ? Math.round((w * img.h) / img.w) : 300;
    out.push(new Paragraph({
      spacing: { before: 120, after: 40 },
      children: [new ImageRun({
        data: u8,
        type: img.dataUrl.includes('image/png') ? 'png' : 'jpg',
        transformation: { width: w, height: h },
      })],
    }));
    out.push(p(`图：${img.label}`, { gray: true }));
  }
  return out;
}

export async function buildReportDocx(input: ReportInput): Promise<Blob> {
  const { vars, material, loads, model, sim, solve, fields = [], sourceName, title, loadCases = [], requirement } = input;
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: title || '输电塔设计计算书', bold: true, size: 32 })] }),
    new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { after: 200 },
      children: [new TextRun({ text: `V0.5 · 生成于 ${new Date().toLocaleString('zh-CN')} · 来源 ${sourceName || '未上传'}`, size: 17, color: '8A94A6' })],
    }),
  );

  if (requirement) {
    children.push(h2('〇、任务要求'), p(requirement));
  }

  children.push(h2('一、设计参数'));
  children.push(numTable([
    ['收分比', `${vars.taper_ratio}`, '横担悬挑', `${vars.arm_overhang_mm} mm`],
    ['横担构造高', `${vars.arm_height_mm} mm`, '截面', `${vars.section_id}`],
    ['柱脚螺钉', `${vars.screw_count}`, '实算工况', `左 ${loads.kgLeft} / 右 ${loads.kgRight} kg`],
    ['E', `${material.E_GPa} GPa`, 'ρ', `${material.density_g_cm3} g/cm³`],
    ['抗拉', `${material.tensile_MPa} MPa`, '抗压', `${material.compressive_MPa} MPa`],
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
    children.push(p('未上传计算书，无抽取证据。', { gray: true }));
  }

  if ((input.images || []).length) {
    children.push(h2('三·图 图件证据'));
    children.push(...(await imageBlocks(input)));
  }

  children.push(h2('四、结构模型'));
  children.push(p(`节点 ${model.nodes.length}（柱脚 ${model.nodes.filter((n) => n.fixed).length} · 挂点 ${model.nodes.filter((n) => n.hang).length}）· 杆件 ${model.bars.length}`, { mono: true }));

  const simNodes = sim?.nodes ?? [];
  const nodeRows = simNodes.slice(0, 24).map((n) => [n.id, `${n.x}`, `${n.y}`, `${n.z}`, n.mag != null ? n.mag.toFixed(3) : '—']);
  children.push(head(`节点位移（前 ${nodeRows.length} / ${simNodes.length} 个，mm）`));
  if (nodeRows.length) children.push(numTable([['节点', 'X', 'Y', 'Z', '位移'], ...nodeRows]));

  const byId = new Map(model.bars.map((b) => [b.id, b]));
  const groupAgg = new Map<string, { n: number; maxN: number; maxAbsS: number; maxL: number }>();
  for (const sb of sim?.bars ?? []) {
    const g = byId.get(sb.id)?.group || sb.group || 'other';
    const cur = groupAgg.get(g) || { n: 0, maxN: 0, maxAbsS: 0, maxL: 0 };
    cur.n += 1;
    cur.maxN = Math.max(cur.maxN, Math.abs(sb.N_N ?? 0));
    cur.maxAbsS = Math.max(cur.maxAbsS, Math.abs(sb.stress_MPa ?? 0));
    cur.maxL = Math.max(cur.maxL, sb.L_mm ?? 0);
    groupAgg.set(g, cur);
  }
  const grpRows = Array.from(groupAgg.entries()).sort((a, b) => b[1].maxAbsS - a[1].maxAbsS)
    .map(([g, a]) => [g, `${a.n}`, a.maxN.toFixed(1), a.maxAbsS.toFixed(3), `${Math.round(a.maxL)}`]);
  children.push(head('杆件分组汇总'));
  if (grpRows.length) children.push(numTable([['分组', '根数', '|N| 最大 N', 'σ 最大 MPa', '杆长 mm'], ...grpRows]));

  const topBars = (sim?.bars ?? []).filter((b) => byId.has(b.id))
    .sort((a, b) => Math.abs(b.stress_MPa ?? 0) - Math.abs(a.stress_MPa ?? 0)).slice(0, 10)
    .map((b) => [b.id, byId.get(b.id)?.group || '—', byId.get(b.id)?.section || '—', `${Math.round(b.L_mm ?? 0)}`, (b.N_N ?? 0).toFixed(1), (b.stress_MPa ?? 0).toFixed(3)]);
  children.push(head('内力最大 Top 10'));
  if (topBars.length) children.push(numTable([['杆件', '分组', '截面', 'L mm', 'N N', 'σ MPa'], ...topBars]));

  children.push(h2('五、求解结果'));
  children.push(numTable([
    ['最大位移', sim?.max_disp_mm != null ? `${Number(sim.max_disp_mm).toFixed(5)} mm` : '—', '最大应力', sim?.max_stress_MPa != null ? `${Number(sim.max_stress_MPa).toFixed(3)} MPa` : '—'],
    ['顶部侧移', solve?.responses?.top_sway_mm != null ? `${Number(solve.responses.top_sway_mm).toFixed(3)} mm` : '—', '破坏顺序', (solve?.meta?.failure_sequence || []).join(' → ') || '未触发'],
  ]));

  children.push(h2('六、判据逐条验算'));
  for (const c of solve?.criteria || []) {
    const fail = c.pass === false;
    const und = !fail && (c.undecidable === true || c.pass == null);
    const word = fail ? '未通过' : und ? '不可判定' : '通过';
    children.push(new Paragraph({
      spacing: { before: 100 },
      children: [
        new TextRun({ text: `${c.id} ${c.name || c.mechanism || ''}　`, bold: true, size: 20 }),
        new TextRun({ text: word, bold: true, size: 19, color: fail ? 'DC2626' : und ? '8A94A6' : '16A34A' }),
      ],
    }));
    if (c.mechanism) children.push(p(c.mechanism, { gray: true }));
    children.push(numTable([[ 
      '计算值', c.value != null ? String(c.value) : '—',
      '限值', c.limit != null ? String(c.limit) : '—',
      '比值', c.ratio != null ? String(c.ratio) : '—',
    ]]));
    if (c.note) children.push(p(`说明：${c.note}`, { gray: true }));
  }
  if (!solve?.criteria?.length) children.push(p('无判据结果（求解未返回 criteria）。', { gray: true }));

  children.push(h2('七、材料用量核对'));
  const secCount = new Map<string, number>();
  model.bars.forEach((b) => secCount.set(b.section || '—', (secCount.get(b.section || '—') || 0) + 1));
  const matRows = Array.from(secCount.entries()).map(([s, n]) => [s, `${n}`]);
  children.push(numTable([['截面', '用量（根）'], ...matRows]));
  children.push(p('用量须对照赛题表 1 各截面发放上限；超限即不可制作，属硬约束。', { gray: true }));

  children.push(h2('八、边界'));
  children.push(p('判据阈值中标注「建模假定」的条目待材料 / 节点试验标定；本计算书不承诺任何分数、名次或评审结论。', { gray: true }));
  children.push(p('证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定的部分不构成验算结论。', { gray: true }));
  children.push(p(`本文件由 V0.5 工作台生成（Word 版），结构模型与判据结果可复现。实算通道：${solve?.via || sim?.via || '—'}。`, { gray: true }));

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
