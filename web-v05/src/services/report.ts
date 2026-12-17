/* 计算书 HTML 生成：工作台与演示共用。
 * 正文结构（对齐旧版 P3 计算书的完整性，不只有参数+结论）：
 *   一 设计参数  二 荷载组合  三 抽取证据  四 结构模型（节点表+杆件分组与 Top 内力量）
 *   五 求解结果（位移/应力）  六 六判据逐条验算（值/限值/比值/过程）  七 材料用量  八 边界 */
import type { DesignVars, Material, SimResult, SolveResult } from './kernel';
import type { Model } from '../model/types';
import type { MappedField } from './extract';
import { fmtDisp, fmtForce, fmtLen, fmtRatio, fmtStress } from '../model/format';

export type ReportInput = {
  vars: DesignVars;
  material: Material;
  loads: { kgLeft: number; kgRight: number };
  model: Model;
  sim: SimResult | null;
  solve: SolveResult | null;
  fields?: MappedField[];
  sourceName?: string;
  title?: string;
  /** 荷载组合表（演示线给三级参考工况；真实使用线给本次实算工况） */
  loadCases?: Array<{ label: string; totalKg: number; dist: string; note?: string }>;
  requirement?: string;
  /** 图件证据（原件侧视图 / 图纸测量页等，dataURL 自包含嵌入 docx/HTML） */
  images?: Array<{ label: string; dataUrl: string; w?: number; h?: number }>;
  /** Word 计算书云图：当前分量 / 变形放大 / 结果出处 */
  field?: string;
  deformScale?: number;
  provenance?: { kernel_sha?: string; kernel_file?: string; computed_at?: string; channel?: string; service?: string };
};

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
const fmt = (v: unknown, d = 3) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));

export function buildReportHtml(input: ReportInput): string {
  const { vars, material, loads, model, sim, solve, fields = [], sourceName, title, loadCases = [], requirement, images = [] } = input;

  /* ---- 四、结构模型：杆件按分组聚合 + 内力量 Top 10 ---- */
  const simBars = sim?.bars ?? [];
  const byId = new Map(model.bars.map((b) => [b.id, b]));
  const groupAgg = new Map<string, { n: number; maxN: number; maxAbsS: number; maxL: number }>();
  for (const sb of simBars) {
    const g = byId.get(sb.id)?.group || sb.group || 'other';
    const cur = groupAgg.get(g) || { n: 0, maxN: -Infinity, maxAbsS: 0, maxL: 0 };
    cur.n += 1;
    cur.maxN = Math.max(cur.maxN, Math.abs(sb.N_N ?? 0));
    cur.maxAbsS = Math.max(cur.maxAbsS, Math.abs(sb.stress_MPa ?? 0));
    cur.maxL = Math.max(cur.maxL, sb.L_mm ?? 0);
    groupAgg.set(g, cur);
  }
  const groupRows = Array.from(groupAgg.entries())
    .sort((a, b) => b[1].maxAbsS - a[1].maxAbsS)
    .map(([g, a]) =>
      `<tr><td>${esc(g)}</td><td class="num">${a.n}</td><td class="num">${fmtForce(a.maxN)}</td><td class="num">${fmtStress(a.maxAbsS)}</td><td class="num">${fmtLen(a.maxL)}</td></tr>`
    ).join('');
  const topBars = simBars
    .filter((b) => byId.has(b.id))
    .sort((a, b) => Math.abs(b.stress_MPa ?? 0) - Math.abs(a.stress_MPa ?? 0))
    .slice(0, 10)
    .map((b) => {
      const mb = byId.get(b.id)!;
      const s = mb.section || '—';
      return `<tr><td class="num">${esc(b.id)}</td><td>${esc(mb.group || '—')}</td><td class="num">${esc(s)}</td><td class="num">${fmtLen(b.L_mm)}</td><td class="num">${fmtForce(b.N_N)}</td><td class="num">${fmtStress(b.stress_MPa)}</td></tr>`;
    }).join('');
  const nodeRoles = new Map(model.nodes.map((n) => [n.id, (n.fixed ? '柱脚 ' : '') + (n.hang ? '挂点' : '')]));
  const nodeRows = (sim?.nodes ?? [])
    .slice(0, 24)
    .map((n) =>
      `<tr><td class="num">${esc(n.id)}</td><td class="num">${fmtLen(n.x)}</td><td class="num">${fmtLen(n.y)}</td><td class="num">${fmtLen(n.z)}</td><td>${esc(nodeRoles.get(n.id) || '')}</td><td class="num">${n.mag != null ? fmtDisp(n.mag) : '—'}</td></tr>`
    ).join('');

  /* ---- 六、判据逐条验算 ---- */
  const critBlocks = (solve?.criteria || []).map((c) => {
    const fail = c.pass === false;
    const und = !fail && (c.undecidable === true || c.pass == null);
    const cls = fail ? 'bad' : und ? 'und' : 'ok';
    const word = fail ? '未通过' : und ? '不可判定' : '通过';
    return `<div class="crit ${cls}-bar">
<div class="crit-head"><span class="mono">${esc(c.id)}</span> ${esc(c.name || c.mechanism || '')}<span class="pill ${cls}">${word}</span></div>
<div class="crit-body">
  ${c.mechanism ? `<p class="muted">${esc(c.mechanism)}</p>` : ''}
  <table class="kv">
    <tr><td>计算值</td><td class="num">${fmt(c.value)}</td><td>限值</td><td class="num">${c.limit != null ? fmt(c.limit) : '—'}</td></tr>
    <tr><td>比值</td><td class="num">${fmtRatio(c.ratio)}</td><td>说明</td><td>${esc(c.note || '—')}</td></tr>
  </table>
</div></div>`;
  }).join('');

  /* ---- 二、荷载组合 ---- */
  const loadRows = loadCases.length
    ? loadCases.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${l.totalKg}</td><td>${esc(l.dist)}</td><td class="muted">${esc(l.note || '')}</td></tr>`).join('')
    : `<tr><td>本次实算</td><td class="num">${loads.kgLeft + loads.kgRight}</td><td>左 ${loads.kgLeft} / 右 ${loads.kgRight} kg</td><td>控制工况</td></tr>`;

  /* ---- 七、材料用量 ---- */
  const secCount = new Map<string, number>();
  model.bars.forEach((b) => secCount.set(b.section || '—', (secCount.get(b.section || '—') || 0) + 1));
  const matRows = Array.from(secCount.entries()).map(([s, n]) => `<tr><td>${esc(s)}</td><td class="num">${n}</td></tr>`).join('');

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title || '输电塔设计计算书')} · V0.5</title>
<style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f;max-width:900px;margin:40px auto;padding:0 24px}
h1{font-size:26px;letter-spacing:-.02em;margin:0 0 4px}h2{font-size:15px;margin:30px 0 10px;padding-bottom:6px;border-bottom:1px solid #e8e8ed}
.muted{color:#86868b}.mono{font-family:ui-monospace,Consolas,monospace}
table{width:100%;border-collapse:collapse;font-size:12.5px;margin:8px 0}th,td{border-bottom:1px solid #e8e8ed;padding:6px 8px;text-align:left;vertical-align:top}
th{color:#86868b;font-weight:500;font-size:11px}
.num{font-family:ui-monospace,Consolas,monospace}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.card{border:1px solid #e8e8ed;border-radius:10px;padding:10px 12px;font-size:12.5px}
.crit{border:1px solid #e8e8ed;border-radius:10px;margin:8px 0;overflow:hidden}
.crit-head{padding:8px 12px;font-weight:600;font-size:13px;background:#fafafa}
.crit-body{padding:4px 12px 10px}
.ok-bar .crit-head{border-left:3px solid #1a7f37}.bad .pill{background:#fde8e6;color:#b3261e}.und .pill{background:#f2f2f4;color:#86868b}.ok .pill{background:#e6f4ea;color:#1a7f37}
.bad-bar .crit-head{border-left:3px solid #b3261e}.und-bar .crit-head{border-left:3px solid #86868b}
.crit .pill{float:right;border-radius:20px;padding:1px 10px;font-size:11px;font-weight:600}
.kv td{padding:3px 8px}.kv td:nth-child(odd){color:#86868b;width:64px}
.foot{margin-top:36px;padding-top:12px;border-top:1px solid #e8e8ed;color:#86868b;font-size:11.5px;line-height:1.7}</style></head><body>
<h1>${esc(title || '输电塔设计计算书')}</h1>
<div class="muted">V0.5 · 生成于 ${new Date().toLocaleString('zh-CN')} · 来源 ${esc(sourceName || '未上传')}</div>

${requirement ? `<h2>〇、任务要求</h2><p>${esc(requirement)}</p>` : ''}

<h2>一、设计参数</h2>
<div class="grid">
<div class="card">收分比 <b>${esc(vars.taper_ratio)}</b><br>横担悬挑 <b>${esc(vars.arm_overhang_mm)} mm</b><br>横担构造高 <b>${esc(vars.arm_height_mm)} mm</b></div>
<div class="card">截面 <b class="mono">${esc(vars.section_id)}</b><br>柱脚螺钉 <b>${esc(vars.screw_count)}</b><br>实算工况 <b>左 ${loads.kgLeft} / 右 ${loads.kgRight} kg</b></div>
<div class="card">E <b>${esc(material.E_GPa)} GPa</b> · ρ <b>${esc(material.density_g_cm3)} g/cm³</b>${material.poisson_ratio ? `<br>ν <b>${esc(material.poisson_ratio)}</b>` : ''}</div>
<div class="card">抗拉 <b>${esc(material.tensile_MPa)} MPa</b> · 抗压 <b>${esc(material.compressive_MPa)} MPa</b></div>
</div>

<h2>二、荷载组合</h2>
<table><thead><tr><th>工况</th><th>总重 kg</th><th>分布</th><th>备注</th></tr></thead><tbody>${loadRows}</tbody></table>

<h2>三、抽取证据（原文 → 采用）</h2>
${fields.length ? `<table><thead><tr><th>字段</th><th>采用值</th><th>原文证据</th><th>状态</th></tr></thead><tbody>${fields.map((f) => `<tr><td>${esc(f.label)}</td><td class="num">${esc(f.value ?? '—')}</td><td class="muted">${esc(f.raw ?? '—')}${f.line != null ? `（L${f.line}）` : ''}</td><td>${f.status === 'adopted' ? '采用' : f.status === 'rejected' ? '需人工' : '未读出'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">未上传计算书，无抽取证据。</p>'}

${images.length ? `<h2>三·图 图件证据</h2>${images.map((im) => `<figure style="margin:10px 0"><img src="${im.dataUrl}" style="max-width:560px;border:1px solid #e8e8ed;border-radius:8px" alt="${esc(im.label)}"><figcaption class="muted" style="margin-top:4px">图：${esc(im.label)}</figcaption></figure>`).join('')}` : ''}

<h2>四、结构模型</h2>
<div class="grid">
<div class="card">节点 <b class="mono">${model.nodes.length}</b>（柱脚 ${model.nodes.filter((n) => n.fixed).length} · 挂点 ${model.nodes.filter((n) => n.hang).length}）</div>
<div class="card">杆件 <b class="mono">${model.bars.length}</b>（${Array.from(secCount.entries()).map(([s, n]) => `${s}×${n}`).join(' · ') || '—'}）</div>
</div>
<h3 style="font-size:13px;margin:14px 0 4px">节点位移（前 ${Math.min(24, (sim?.nodes?.length || 0))} / ${(sim?.nodes?.length || 0)} 个）</h3>
<table><thead><tr><th>节点</th><th>X</th><th>Y</th><th>Z</th><th>角色</th><th>位移 mm</th></tr></thead><tbody>${nodeRows || '<tr><td colspan="6" class="muted">无节点数据</td></tr>'}</tbody></table>
<h3 style="font-size:13px;margin:14px 0 4px">杆件分组汇总</h3>
<table><thead><tr><th>分组</th><th>根数</th><th>|N| 最大 N</th><th>σ 最大 MPa</th><th>杆长 mm</th></tr></thead><tbody>${groupRows || '<tr><td colspan="5" class="muted">无杆件数据</td></tr>'}</tbody></table>
<h3 style="font-size:13px;margin:14px 0 4px">内力最大 Top 10</h3>
<table><thead><tr><th>杆件</th><th>分组</th><th>截面</th><th>L mm</th><th>N N</th><th>σ MPa</th></tr></thead><tbody>${topBars || '<tr><td colspan="6" class="muted">无杆件数据</td></tr>'}</tbody></table>

<h2>五、求解结果（${esc(loadCases.find((l) => l.note?.includes('控制'))?.label || '本次实算')}）</h2>
<div class="grid">
<div class="card">最大位移 <b class="mono">${fmtDisp(sim?.max_disp_mm)} mm</b></div>
<div class="card">最大应力 <b class="mono">${fmtStress(sim?.max_stress_MPa)} MPa</b></div>
<div class="card">顶部侧移 <b class="mono">${fmtDisp(solve?.responses?.top_sway_mm)} mm</b></div>
<div class="card">破坏顺序 <b class="mono" style="font-size:11px">${esc((solve?.meta?.failure_sequence || []).join(' → ') || '未触发')}</b></div>
</div>

<h2>六、判据逐条验算</h2>
${critBlocks || '<p class="muted">无判据结果（求解未返回 criteria）。</p>'}

<h2>七、材料用量核对</h2>
<table style="max-width:360px"><thead><tr><th>截面</th><th>用量（根）</th></tr></thead><tbody>${matRows || '<tr><td colspan="2" class="muted">—</td></tr>'}</tbody></table>
<p class="muted">用量须对照赛题表 1 各截面发放上限；超限即不可制作，属硬约束。</p>

<div class="foot">
边界：判据阈值中标注「建模假定」的条目待材料 / 节点试验标定；本计算书不承诺任何分数、名次或评审结论。<br>
证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定的部分不构成验算结论。<br>
本文件由 V0.5 工作台生成，结构模型与判据结果可复现；手改几何已通过结构通道（preset=generic）实算。
</div></body></html>`;
}

export function downloadReport(input: ReportInput) {
  const blob = new Blob([buildReportHtml(input)], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tower-report-${Date.now()}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
}
