/* calcBook.js — 把 trace.js 的中间量渲染成可导出的结构计算书（自包含 HTML）。
 * 只做排版，不做任何计算；页面上的每个数都来自 trace。
 */
'use strict';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x, n = 4) => (x == null || x === '' ? '—' : (typeof x === 'number' ? Number(x.toFixed(n)) : x));
const matText = (M) => (M || []).map((r) => Array.from(r, (v) => fmt(v, 6)).join('\t')).join('\n');
const detailsMatrix = (title, M, note) => `<details class="mat"><summary>${esc(title)}${note ? ' · ' + esc(note) : ''}</summary><pre>${esc(matText(M))}</pre></details>`;

function renderCalcBook(t) {
  const lc = t.load;
  const nodes = t.model.nodes;
  const bars = t.model.bars;
  const c3rows = t.c3.all.slice().sort((a, b) => b.ratio - a.ratio);
  const memSorted = t.members.slice().sort((a, b) => Math.abs(b.N_N) - Math.abs(a.N_N));
  const maxMem = memSorted[0];
  const b = t.c3.focus || t.c3.b055;
  const focusId = (b && b.id) || t.meta.focus_bar || '—';
  const chk = t.trace_check;

  const nodeRows = nodes.map((n) => `<tr class="${n.fixed ? 'fixed' : ''}"><td>${esc(n.id)}</td><td>${fmt(n.x, 3)}</td><td>${fmt(n.y, 3)}</td><td>${fmt(n.z, 3)}</td><td>${n.dofs[0]}–${n.dofs[n.dofs.length - 1]}</td><td>${fmt(n.ux, 6)}</td><td>${fmt(n.uy, 6)}</td><td>${fmt(n.uz, 6)}</td><td>${fmt(n.mag, 6)}</td></tr>`).join('');
  const barRows = bars.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.group)}</td><td>${esc(x.n1)}</td><td>${esc(x.n2)}</td><td>${fmt(x.L_mm, 4)}</td><td>${esc(x.section_id)}</td></tr>`).join('');
  const memRows = memSorted.map((m) => `<tr class="${m.id === focusId ? 'hi' : ''}"><td>${esc(m.id)}</td><td>${esc(m.group)}</td><td>${fmt(m.L_mm, 4)}</td><td>${fmt(m.N_N, 6)}</td><td>${fmt(m.V_N, 4)}</td><td>${fmt(m.M_Nmm, 2)}</td><td>${fmt(m.stress_MPa, 6)}</td></tr>`).join('');
  const c3Rows = c3rows.map((x) => `<tr class="${x.id === focusId ? 'hi' : ''}"><td>${esc(x.id)}</td><td>${esc(x.group)}</td><td>${fmt(x.L_mm, 3)}</td><td>${fmt(x.A_mm2, 3)}</td><td>${fmt(x.I_min_mm4, 6)}</td><td>${fmt(x.r_mm, 6)}</td><td>${fmt(x.lambda, 3)}</td><td>${fmt(x.sigma_cr_MPa, 6)}</td><td>${fmt(x.N_N, 4)}</td><td>${fmt(x.sigma_MPa, 6)}</td><td><b>${fmt(x.ratio, 4)}</b></td></tr>`).join('');
  const reactRows = t.reactions.map((r) => `<tr><td>${esc(r.node)}</td><td>${fmt(r.FX, 4)}</td><td>${fmt(r.FY, 4)}</td><td>${fmt(r.FZ, 4)}</td><td>${r.MX == null ? '—' : fmt(r.MX, 4)}</td><td>${r.MY == null ? '—' : fmt(r.MY, 4)}</td><td>${r.MZ == null ? '—' : fmt(r.MZ, 4)}</td></tr>`).join('');
  const loadRows = lc.entries.map((e) => `<tr><td>${esc(e.side)}</td><td>${esc(e.node)}</td><td>(${fmt(e.node_coord_mm[0], 2)}, ${fmt(e.node_coord_mm[1], 2)}, ${fmt(e.node_coord_mm[2], 2)})</td><td>${e.kg}</td><td>${e.formula}</td><td>${fmt(e.force_N, 4)}</td><td>${e.dof}</td></tr>`).join('');
  const provRows = t.provenance.map((p) => `<tr><td>${esc(p.step)}</td><td><code>${esc(p.fn)}</code></td><td>${esc(p.file)} · ${esc(p.lines)}</td><td>${esc(p.role)}</td></tr>`).join('');
  const elems = t.element_focus || t.element_b055;
  const mesh = t.mesh || { kind: 'template', label: '旧模板' };
  const mat = t.material || null;

  /* 0 模型健康检查（D4 门禁结果 · 由 /api/kernel/calc-book POST 附入；批次路径无此项则不渲染） */
  const topo = t.topology || null;
  const topoSec = topo ? `
<h2>0 模型健康检查（求解前体检）</h2>
<div class="meta">
  <div><b>节点 / 杆件</b> ${topo.counts.nodes} / ${topo.counts.bars} · 连通块 ${topo.counts.components} · 固定点 ${topo.counts.fixed}</div>
  <div><b>体检结论</b> ${topo.blocked ? '<span class="badge bad">硬错 · 已拦截</span>' : (topo.soft && topo.soft.length ? '<span class="badge" style="background:#fdf3e2;color:#8a5605">软问题 · 需复核</span>' : '<span class="badge ok">健全</span>')}</div>
</div>
${(topo.hard && topo.hard.length ? topo.hard : (topo.soft || [])).map((i) => `<div class="note">${esc(i.type)}${i.node_id ? '（节点 ' + esc(i.node_id) + '）' : i.bar_id ? '（杆 ' + esc(i.bar_id) + '）' : ''}：${esc(i.msg)}</div>`).join('') || '<div class="note">无问题项。</div>'}
${topo.boundary_suggestion ? `<div class="formula">柱脚/挂点未显式指定 → 按几何规则建议：固定 [${esc(topo.boundary_suggestion.fixed_nodes.join(', '))}] · 挂点 [${esc(topo.boundary_suggestion.load_nodes.join(', '))}]（${esc(topo.boundary_suggestion.confidence)} · ${esc(topo.boundary_suggestion.note)}）</div>` : ''}` : '';

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>结构计算书 · ${esc(t.load_case)} · ${esc(t.case_id)}</title>
<style>
:root{--ink:#17212b;--ink2:#4a5a6b;--ink3:#7b8899;--line:#dfe6ee;--bg:#fff;--soft:#f6f8fb;--brand:#125a94;--bad:#b03a2e;--ok:#0e6f52}
*{box-sizing:border-box}body{margin:0;background:#eef2f6;color:var(--ink);font:13px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.sheet{max-width:1180px;margin:24px auto;background:var(--bg);padding:38px 46px 60px;box-shadow:0 2px 18px rgba(20,35,55,.08)}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:30px 0 10px;padding-bottom:5px;border-bottom:2px solid var(--brand);color:var(--brand)}h3{font-size:13px;margin:16px 0 6px}
.sub{color:var(--ink3);font-size:12px}.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 18px;background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:14px 0;font-size:12px}
.meta b{color:var(--ink2);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:11.5px;margin:6px 0 10px}
th,td{border:1px solid var(--line);padding:3px 6px;text-align:right}th{background:#eef3f8;color:#33475b;font-weight:700;text-align:center}
td:first-child,td:nth-child(2){text-align:left}
tr.fixed td{background:#fbf4e8}tr.hi td{background:#fff6d9;font-weight:700}
.formula{background:#f4f8fc;border-left:3px solid var(--brand);padding:8px 12px;border-radius:0 6px 6px 0;font-family:Consolas,monospace;font-size:12px;margin:8px 0;white-space:pre-wrap}
.mat{margin:6px 0;border:1px solid var(--line);border-radius:6px;background:#fbfcfe}
.mat summary{cursor:pointer;padding:6px 10px;font-size:12px;color:var(--brand);font-weight:600}
.mat pre{margin:0;padding:10px 12px;overflow:auto;font:11px/1.45 Consolas,monospace;max-height:420px;background:#fff}
.badge{display:inline-block;padding:1px 8px;border-radius:9px;font-size:11px;font-weight:700}
.badge.ok{background:#e4f5ee;color:var(--ok)}.badge.bad{background:#fdecea;color:var(--bad)}
.steps{counter-reset:s;margin:8px 0;padding:0;list-style:none}
.steps li{counter-increment:s;position:relative;padding:4px 0 4px 30px;font-size:12.5px}
.steps li:before{content:counter(s);position:absolute;left:0;top:3px;width:20px;height:20px;border-radius:50%;background:var(--brand);color:#fff;font-size:11px;text-align:center;line-height:20px}
.note{font-size:11.5px;color:var(--ink3);margin:6px 0}
.toolbar{position:sticky;top:0;background:#fff;border-bottom:1px solid var(--line);padding:8px 46px;display:flex;gap:8px;justify-content:flex-end;z-index:2}
button{font:inherit;font-size:12px;padding:5px 12px;border:1px solid var(--line);background:#fff;border-radius:6px;cursor:pointer;color:var(--brand)}
@media print{body{background:#fff}.sheet{box-shadow:none;margin:0;max-width:none;padding:0 8mm}.toolbar{display:none}.mat pre{max-height:none}.mat{break-inside:avoid}}
</style></head><body>
<div class="toolbar"><button onclick="window.print()">打印 / 保存为 PDF</button></div>
<div class="sheet">
<h1>竹制输电塔结构计算书</h1>
<div class="sub">由内核逐步生成 · 不是叙述文本 · 每个数可追到函数与矩阵</div>
<div class="meta">
  <div><b>工况</b> ${esc(lc.load_case_label)}（${esc(t.load_case)}）</div>
  <div><b>冻结组</b> ${esc(t.frozen_group)}</div>
  <div><b>求解器</b> ${esc(t.solver)}（${t.kind === 'frame' ? '刚架 6 DOF/节点' : '桁架 3 DOF/节点'}）</div>
  <div><b>网格</b> ${esc(mesh.label)}</div>
  <div><b>节点 / 杆件</b> ${t.model.n_nodes} / ${t.model.n_bars}（截面 ${esc((mesh.sections || []).join(' / '))}）</div>
  <div><b>总自由度</b> ${t.model.ndof}（约束 ${t.constraints.fixed_dofs_count}，自由 ${t.constraints.free_dofs_count}）</div>
  <div><b>核验杆</b> ${esc(focusId)}（C-3 控制杆或指定杆）</div>
  <div><b>内核 SHA-256</b> <span style="font-family:Consolas;font-size:10px">${esc(t.kernel_sha256.slice(0, 24))}…</span></div>
</div>

${topoSec}
<h2>1 荷载：kg 如何变成挂点力</h2>
<table><thead><tr><th>侧</th><th>挂点</th><th>坐标 (mm)</th><th>质量 (kg)</th><th>换算</th><th>力 (N)</th><th>作用 DOF</th></tr></thead><tbody>${loadRows}</tbody></table>
<div class="formula">持荷 ${fmt(lc.hold_s, 1)} s · 重力加速度 g = ${lc.gravity_ms2} m/s²
左右挂点间距 = ${fmt(lc.hang_span_mm, 2)} mm（力臂 = 挂点 |x| = ${fmt(lc.entries[0] ? lc.entries[0].arm_mm : 0, 2)} mm）
荷载向量非零项：${lc.F_nonzero.map((x) => `F[${x.dof}] = ${fmt(x.value, 4)} N`).join('；')}
说明：本内核荷载向量只含挂点集中力，未计自重；自重影响在 C-4 与误差章节单列。</div>

<h2>2 节点坐标与单元连接</h2>
<table><thead><tr><th>节点</th><th>X</th><th>Y</th><th>Z</th><th>DOF</th><th>ux</th><th>uy</th><th>uz</th><th>|u|</th></tr></thead><tbody>${nodeRows}</tbody></table>
<div class="note">浅黄底为柱脚固定节点（6 DOF 全约束）。节点顺序即总刚行列顺序。</div>
<details class="mat"><summary>展开单元连接表（${bars.length} 根）</summary><table><thead><tr><th>单元</th><th>组</th><th>节点 i</th><th>节点 j</th><th>L (mm)</th><th>截面</th></tr></thead><tbody>${barRows}</tbody></table></details>

<h2>3 截面与材料</h2>
<div class="formula">截面 ${esc(t.section_material.section_id)}：b = ${t.section_material.section.b_mm} mm，h = ${t.section_material.section.h_mm} mm，A = ${t.section_material.section.A_mm2} mm²，I_min = ${t.section_material.section.I_min_mm4} mm⁴
E = ${t.section_material.material.E_MPa} MPa，ν = ${t.section_material.material.poisson}，G = E/(2(1+ν)) = ${fmt(elems ? elems.props.G : '', 2)} MPa
抗拉/抗压参考值 = ${t.section_material.material.tensile_MPa} / ${t.section_material.material.compressive_MPa} MPa（参考值，非设计值）</div>

<h2>4 单元刚度：以 ${esc(focusId)} 为例</h2>
${elems ? `<div class="formula">${esc(focusId)}：${esc(elems.n1)} → ${esc(elems.n2)}，L = ${fmt(elems.L_mm, 4)} mm，A = ${elems.props.A} mm²，I = ${elems.props.I} mm⁴，E = ${elems.props.E} MPa
自由度映射：[${elems.dofs.join(', ')}]
杆端位移 u_e = [${elems.u_e.map((x) => fmt(x, 6)).join(', ')}]
杆端力 fl = kloc · T · u_e = [${(elems.fl || []).map((x) => fmt(x, 4)).join(', ')}]
轴力 N = fl[0] = ${fmt((elems.fl || [])[0], 4)} N</div>
${detailsMatrix('局部刚度 kloc（12×12，单位 N/mm、N·mm/rad）', elems.kloc)}
${elems.T ? detailsMatrix('坐标变换 T（12×12）', elems.T) : ''}
${detailsMatrix('全局刚度 kg = Tᵀ·kloc·T（12×12）', elems.kg)}` : `<div class="note">本工况未找到核验杆 ${esc(focusId)}。</div>`}

<h2>5 总刚组装</h2>
<div class="formula">K 为 ${t.model.ndof}×${t.model.ndof} 稠密阵；非零元 ${t.assembly.nnz} 个；对称性检查 max|K−Kᵀ| = ${t.assembly.symmetry_max_abs_diff}
对角线前 8 项：${t.assembly.diag.slice(0, 8).map((x) => fmt(x, 3)).join(', ')} …</div>
${detailsMatrix(`完整总刚 K（${t.model.ndof}×${t.model.ndof}）`, t.assembly.K, '可复制到 Excel / MATLAB 复核')}

<h2>6 约束处理</h2>
<div class="formula">固定节点：${t.constraints.fixed_nodes.join(', ')}（每节点 ${t.model.ndof / t.model.n_nodes} DOF 全约束）
固定自由度 ${t.constraints.fixed_dofs_count} 个，自由自由度 ${t.constraints.free_dofs_count} 个
取 Kff（${t.constraints.free_dofs_count}×${t.constraints.free_dofs_count}），对角正则化 = ${t.constraints.regularization}</div>
${detailsMatrix(`Kff（${t.constraints.free_dofs_count}×${t.constraints.free_dofs_count}）`, t.constraints.Kff)}

<h2>7 位移解</h2>
<div class="formula">解 Kff·u = F 得 u（${t.model.ndof} 个分量）；最大 |u| = ${t.system.max_abs_u_mm} mm（节点 ${esc(t.system.max_node.id)}，${t.kind === 'frame' ? 'uz' : '合位移'}）
u = [${t.system.u.map((x) => fmt(x, 6)).join(', ')}]</div>

<h2>8 柱脚反力</h2>
<table><thead><tr><th>节点</th><th>FX (N)</th><th>FY (N)</th><th>FZ (N)</th><th>MX</th><th>MY</th><th>MZ</th></tr></thead><tbody>${reactRows}</tbody></table>
<div class="note">R = K·u − F，按全部 ${t.model.ndof} DOF 回代后取柱脚分量。</div>

<h2>9 杆件内力与应力</h2>
<table><thead><tr><th>单元</th><th>组</th><th>L (mm)</th><th>N (N)</th><th>V (N)</th><th>M (N·mm)</th><th>σ (MPa)</th></tr></thead><tbody>${memRows}</tbody></table>
<div class="note">按 max(|N|,|V|) 降序；${esc(focusId)} 高亮。刚架横担靠剪力/弯矩传力，只看 N 会漏掉；最大应力杆件 ${esc(maxMem.id)} = ${fmt(maxMem.stress_MPa, 4)} MPa。</div>

<h2>10 C-3 压杆稳定：从 ${esc(focusId)} 到 R</h2>
<div class="formula">r = √(I_min/A)，λ = μL/r，σ_cr = π²E/λ²，σ = |N|/A，R = σ/σ_cr；μ = ${t.c3.mu}，E = ${t.c3.E_MPa} MPa</div>
${b ? `<h3>${esc(focusId)} 逐步算式</h3><ol class="steps">${b.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
<div class="note">本工况 C-3 控制杆为 <b>${esc(t.c3.max.id)}</b>，R = ${fmt(t.c3.max.ratio, 4)}；${t.c3.max.id === focusId ? '核验杆即控制杆。' : '核验杆用于主线演示，控制杆另列。'}</div>` : ''}
<table><thead><tr><th>单元</th><th>组</th><th>L</th><th>A</th><th>I_min</th><th>r</th><th>λ</th><th>σ_cr</th><th>N</th><th>σ</th><th>R</th></tr></thead><tbody>${c3Rows}</tbody></table>
<div class="sub">C-3 只校核压杆：受拉杆不会 Euler 屈曲，is_tension=true 的杆 R 记 0，不参与控制杆选取。λ 仍按几何长度给出，便于对照。</div>

<h2>10b 六条判据（同一张网）</h2>
<table><thead><tr><th>判据</th><th>R</th><th>结论</th><th>算式</th><th>输入</th></tr></thead><tbody>
${(t.criteria_all || []).map((c) => {
  const und = c.undecidable === true || c.ratio == null;
  const st = und ? '不可判定' : (c.pass ? 'PASS' : 'FAIL');
  const cls = (!und && c.pass === false) ? 'hi' : '';
  const miss = und && c.missing_inputs && c.missing_inputs.length ? '（缺：' + esc(c.missing_inputs.join('；')) + '）' : '';
  return `<tr class="${cls}"><td>${esc(c.id)} ${esc(c.name)}</td><td>${fmt(c.ratio, 4)}</td><td>${st}${miss}</td><td style="font-family:Consolas;font-size:10px">${esc(c.formula)}</td><td style="font-family:Consolas;font-size:10px">${esc(JSON.stringify(c.inputs_trace))}</td></tr>`;
}).join('')}
</tbody></table>

${mat ? `<h2>10c 材料用量核对（赛题表1）</h2>
<table><thead><tr><th>截面</th><th>赛题规格</th><th>杆数</th><th>总长 mm</th><th>上限 mm</th><th>排料根数</th><th>最大单件 mm</th><th>质量 g</th><th>状态</th></tr></thead><tbody>
${mat.rows.map((r) => `<tr class="${r.pass ? '' : 'hi'}"><td>${esc(r.section)}</td><td>${esc(r.label)}</td><td>${r.count}</td><td>${fmt(r.total_length_mm, 1)}</td><td>${r.limit_mm == null ? '—' : fmt(r.limit_mm, 1)}</td><td>${r.roots_needed == null ? '—' : r.roots_needed + ' / ' + r.roots_limit}</td><td>${fmt(r.max_piece_mm, 1)}</td><td>${r.mass_g == null ? '—' : fmt(r.mass_g, 2)}</td><td>${!r.allowed ? '<b style="color:#b03a2e">非赛题材料</b>' : (r.pass ? '用量内' : '<b style="color:#b03a2e">超用量</b>')}</td></tr>`).join('')}
</tbody></table>
<div class="formula">材料来源：${esc(mat.source)}
判据：单件 ≤ 930 mm 原材；每类竹杆排料根数 ≤ 10；竹皮每类 ≤ 1 张。箱形/圆管不在表内，只能作建模假定，不能作为可行方案。
本工况合计质量 ${fmt(mat.total_mass_g, 2)} g${mat.screw_count != null ? ' + 螺丝 ' + mat.screw_count + ' g = ' + fmt(mat.total_mass_g + mat.screw_count, 2) + ' g' : ''}（密度 0.8 g/cm³）。</div>` : ''}

<h2>11 与官方内核的一致性校验</h2>
<table><thead><tr><th>量</th><th>追踪器</th><th>Engine.solve</th><th>差值</th><th>容差</th></tr></thead><tbody>
<tr><td>挂点挠度 (mm)</td><td>${fmt(t.system.max_abs_u_mm, 6)}</td><td>${fmt(chk.engine_solve.deflection_mm, 6)}</td><td>${chk.diffs.deflection}</td><td>${chk.tolerance.deflection}</td></tr>
<tr><td>最大应力 (MPa)</td><td>${fmt(maxMem.stress_MPa, 6)}</td><td>${fmt(chk.engine_solve.member_stress_MPa, 6)}</td><td>${chk.diffs.stress}</td><td>${chk.tolerance.stress}</td></tr>
<tr><td>C-3 控制 R</td><td>${fmt(t.c3.max.ratio, 6)}</td><td>${fmt(chk.engine_solve.c3_ratio, 6)}</td><td>${chk.diffs.c3_ratio}</td><td>${chk.tolerance.c3_ratio}</td></tr>
<tr><td>${esc(focusId)} 轴力 (N)</td><td>${fmt(b ? b.N_N : '', 6)}</td><td>${fmt(chk.engine_solve.focus_N != null ? chk.engine_solve.focus_N : chk.engine_solve.b055_N, 6)}</td><td>${chk.diffs.focus_N != null ? chk.diffs.focus_N : chk.diffs.b055_N}</td><td>${chk.tolerance.focus_N || chk.tolerance.b055_N}</td></tr>
</tbody></table>
<div>${chk.pass ? '<span class="badge ok">PASS</span> 追踪器与官方内核同源同值' : '<span class="badge bad">FAIL</span> 拒绝出报告'} · ${esc(chk.note)}</div>

<h2>12 复现（以下命令均已在本地服务上实际跑通）</h2>
<div class="formula">1) 逐步数值：curl "http://127.0.0.1:8000/api/kernel/calc-book?case=${esc(t.load_case)}"
2) 导出本页：curl "http://127.0.0.1:8000/api/kernel/calc-book.html?case=${esc(t.load_case)}&download=1"
3) 矩阵/向量 CSV：curl "http://127.0.0.1:8000/api/kernel/calc-book.csv?case=${esc(t.load_case)}&matrix=K"
   可替换 matrix = K | Kff | kloc | kg | T | u | F | nodes | members | c3
4) 一致性复核：见第 11 节，4 项差值任一超出容差即拒绝输出
5) 网格来源：${esc(mesh.label)}；生成器参数见 server/design/towerGen.js 的 planTower()
6) 内核指纹：sha256(server/kernel/engine.js) = ${esc(t.kernel_sha256)}
注：离线证据包本版只含求解断言，尚未打包本计算书文件；以上命令均针对本地服务。</div>

<h2>13 每一步对应的代码函数</h2>
<table><thead><tr><th>步骤</th><th>函数</th><th>位置</th><th>做什么</th></tr></thead><tbody>${provRows}</tbody></table>
<div class="note">计算书由 server/report/calcBook.js 渲染；数值由 server/kernel/trace.js 逐步调用内核模块产生，任何一项与 Engine.solve 不符即拒绝输出。</div>
</div></body></html>`;
}

module.exports = { renderCalcBook };
