/* server/verify/lba.js — 系统级线性屈曲分析 LBA（V&V 第 2 层：代码验证→模型验证）。
 *
 * 方法（教科书标准做法，全部独立实现，纯 Node 零依赖）：
 *   1. 参考荷载 P_ref 下线性静力求解，得各杆初轴力 N0（拉正压负）；
 *   2. 组装桁架几何刚度 Kg_e = (N0/L)·(G − b·bᵀ)，b=[−c;c]，G=[[I,−I],[−I,I]]（全局坐标）；
 *   3. 广义特征值问题 (K + λ·Kg)φ = 0，等价 Bφ = (1/λ)φ，B = -Kff⁻¹·Kg_ff；
 *   4. 幂迭代求 B 的主导特征值 μ（确定性 LCG 种子，可复现），临界荷载因子 λ_cr = 1/μ。
 * 验证：
 *   C1 对称三脚桁架（θ=30°/20°）轴对称竖向分岔解析解 P_cr=3EA·sin³θ/cos²θ，附振型 z 占比断言；
 *      注：纯桁架单元无弯曲 DOF，孤立杆 Euler 屈曲不可由本方法复现（已在报告中显式声明）；
 *   C2 整塔系统全局分岔 λ_sys，并与逐杆 Euler 局部屈曲筛查并列（不同物理问题，不设同量级门）。
 * 结果写 server/verify/results/lba-latest.json；硬门不过退出码 1。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SECTIONS, G_MS2, MATERIAL_REFERENCE } = require('../core/schema');
const { criticalBucklingFactor } = require('./lba-core');

const E_MPA = MATERIAL_REFERENCE.E_GPa * 1000;
const I_MIN = SECTIONS['3x3'].I_min_mm4;
const A_MM2 = SECTIONS['3x3'].A_mm2;
const EULER_B7_N = 4.441322; // 与 benchmarks.js B7 冻结值一致（L=300, μ=1）
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
const rel = (a, b) => Math.abs(b) < 1e-12 ? Math.abs(a - b) : Math.abs((a - b) / b);

function main() {
  const cases = [];
  const gates = [];

  /* —— C1 对称三脚桁架分岔解析解（铰接桁架 LBA 的可解析基准） ——
   * 重要建模事实：纯铰接桁架单元无弯曲 DOF，孤立柱 Euler 屈曲无法由桁架几何刚度复现；
   * 且任何出平面稳定杆即使零力也会贡献弹性刚度并改变分岔模态（此前两杆架实验已证实）。
   * 干净的可解析基准取对称三脚架：三根等长杆在水平面 120° 均布，顶点竖向加载。
   * 轴对称竖向模态切线刚度 3[EA/L0·sin²θ + N0/L0·cos²θ]=0（几何部分含 −b·bᵀ 修正）
   * → N0_cr = −EA·sin²θ/cos²θ → P_cr,z = 3EA·sin³θ/cos²θ。
   * 横向模态（Σc_x²=1.5cos²θ）：P_cr,lat = 4.5EA·sinθ·cos²θ/(3−1.5cos²θ)，θ=30°/20° 时竖向先控。
   * 修正记录：早期版本误用 (N/L)·G 几何刚度（漏 −b·bᵀ），得 P_cr=3EA·sin³θ 并"验证"通过——
   * 系解析推导与代码犯同一错误所致的循环验证，已修正并由 gnia.js 数值 Jacobian 独立复核。 */
  const tripodAngles = [30, 20];
  for (const thetaDeg of tripodAngles) {
    const theta = thetaDeg * Math.PI / 180;
    const h = 100;
    const r = h / Math.tan(theta);
    const Lb = h / Math.sin(theta);
    const EA = E_MPA * A_MM2;
    const supportPolar = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
    const nodes = supportPolar.map((phi, k) => ({
      id: 'S' + k, x: r * Math.cos(phi), y: r * Math.sin(phi), z: 0,
    }));
    nodes.push({ id: 'C', x: 0, y: 0, z: h });
    const bars = supportPolar.map((_, k) => ({ id: 'b' + k, n1: 'S' + k, n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA }));
    // 参考荷载 P_ref=1 N（FZ=-1），临界荷载 = λ_cr × 1 N
    const res = criticalBucklingFactor(nodes, bars, ['S0', 'S1', 'S2'], [{ id: 'C', FZ: -1 }], { seed: 777 });
    const pCrAnalytic = 3 * EA * Math.sin(theta) ** 3 / Math.cos(theta) ** 2;
    const err = rel(res.lambda_cr, pCrAnalytic);
    // 模态断言：顶点振型应以竖向 z 分量为主（证明幂迭代捕获的是轴对称竖向分岔，而非横向模态）
    const apex = res.mode.find(m => m.id === 'C');
    const zDominance = Math.abs(apex.phi[2]) / apex.mag;
    // 横向模态临界力（留证，必须高于竖向，证明竖向先控）
    const pCrLateral = 4.5 * EA * Math.sin(theta) * Math.cos(theta) ** 2 / (3 - 1.5 * Math.cos(theta) ** 2);
    gates.push({ id: `G1_c1_tripod_${thetaDeg}`, name: `C1 三脚桁架 θ=${thetaDeg}° LBA 临界力 = 3EA·sin³θ/cos²θ 解析解`, tol: 1e-6, actual: err,
      pass: err <= 1e-6, rationale: '顶点单自由度切线刚度解析分岔荷载；特征值应在数值精度内复现' });
    gates.push({ id: `G1m_c1_mode_${thetaDeg}`, name: `C1 θ=${thetaDeg}° 首阶振型为竖向轴对称（z 分量占比 >0.9）`, tol: 0.9, actual: zDominance,
      pass: zDominance > 0.9, rationale: '与解析解对应的模态必须是竖向分岔；捕获横向模态则基准无效' });
    cases.push({ id: `C1_${thetaDeg}`, name: `对称三脚桁架分岔解析解 θ=${thetaDeg}°`,
      analytic: { P_cr_vertical_N: pCrAnalytic, P_cr_lateral_N: pCrLateral, theta_deg: thetaDeg, Lb_mm: Lb, EA_N: EA,
        vertical_governs: pCrAnalytic < pCrLateral },
      lba_lambda_cr_N: res.lambda_cr, iterations: res.iterations, rel_err: err,
      apex_z_dominance: zDominance,
      limitation_note: '纯桁架单元无弯曲 DOF，不能复现孤立杆 Euler 屈曲；Euler 仅用于整塔逐杆筛查' });
  }

  /* —— C2 整塔系统 LBA + 逐杆 Euler 筛查 —— */
  {
    const kernel = (() => {
      const prev = global.window; const sandbox = {}; global.window = sandbox;
      try { require('../kernel/engine.js'); }
      finally { if (prev === undefined) delete global.window; else global.window = prev; }
      return sandbox.Engine;
    })();
    const frame = kernel.simulateCanvas({
      schema_version: '1.0', solver: 'formula', case_id: 'lba-tower', load_case: 'level2_6kg_asym',
      source: 'verification',
      material: { E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3 },
      structure: { preset: 'transmission_tower', design_variables: {
        taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '3x3', screw_count: 4 } },
    });
    if (!frame.ok) throw new Error('整塔内核取模失败：' + frame.error);
    const nodes = frame.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, z: n.z }));
    const bars = frame.bars.map(b => ({ id: b.id, n1: b.n1, n2: b.n2, A_mm2: A_MM2, E_MPa: E_MPA }));
    const forces = [
      { id: frame.hangs.right, FZ: -(frame.load.kg_right || 0) * G_MS2 },
      { id: frame.hangs.left, FZ: -(frame.load.kg_left || 0) * G_MS2 },
    ].filter(f => f.FZ !== 0);
    const lba = criticalBucklingFactor(nodes, bars, frame.feet, forces, { seed: 90210 });

    // 逐杆 Euler 筛查（μ=1 铰接杆），仅压杆参与
    const screening = lba.reference_forces
      .filter(rf => rf.N0_N < -1e-9)
      .map(rf => {
        const ncr = Math.PI ** 2 * E_MPA * I_MIN / rf.L_mm ** 2;
        return { id: rf.id, L_mm: rf.L_mm, N0_N: rf.N0_N, euler_Ncr_N: ncr, ratio_Ncr_over_N: ncr / Math.abs(rf.N0_N) };
      })
      .sort((a, b) => a.ratio_Ncr_over_N - b.ratio_Ncr_over_N);
    const lambdaMember = screening.length ? screening[0].ratio_Ncr_over_N : Infinity;
    // 物理关系：铰接桁架的全局分岔（节点平移）与单杆局部屈曲是两个不同问题。
    // 桁架模型无杆内弯曲 DOF，系统 LBA 只捕获节点侧移分岔；细长压杆的真实失效先由局部 Euler 筛查控制。
    // 硬门只验证二者为正且局部因子不大于全局因子（局部屈曲先于/不晚于整体失稳），比值作诊断留证。
    const localBeforeGlobal = lambdaMember <= lba.lambda_cr + 1e-9;
    gates.push({ id: 'G3_tower_above_reference', name: 'C2 整塔全局分岔因子 λ_sys > 1（参考荷载低于节点侧移分岔）', tol: 1, actual: lba.lambda_cr,
      pass: lba.lambda_cr > 1, rationale: 'λ≤1 意味着参考工况已达全局分岔，模型或荷载存在根本问题' });
    gates.push({ id: 'G4_local_precedes_global', name: 'C2 局部 Euler 筛查因子 ≤ 系统分岔因子（局部屈曲先控）', tol: 0, actual: localBeforeGlobal ? 0 : 1,
      pass: localBeforeGlobal, rationale: '桁架 LBA 不含杆内弯曲模态；局部屈曲估算必须作为更保守的稳定控制值，二者比值仅作诊断不设同量级要求' });
    const topMode = [...lba.mode].sort((a, b) => b.mag - a.mag).slice(0, 6);
    cases.push({ id: 'C2', name: '整塔系统线性屈曲（level2 非对称 6kg 参考荷载）',
      input_hash: hashOf({ nodes, bars, feet: frame.feet, forces }),
      lambda_cr: lba.lambda_cr, iterations: lba.iterations, converged: lba.converged,
      critical_load_N: lba.lambda_cr * forces.reduce((s, f) => s + Math.abs(f.FZ), 0),
      member_screening_lambda: lambdaMember,
      member_screening_breach_under_reference: lambdaMember < 1,
      system_over_member_ratio_diagnostic: lba.lambda_cr / lambdaMember,
      top_mode_nodes: topMode,
      screening_top5: screening.slice(0, 5),
    });
  }

  const allPass = gates.every(g => g.pass);
  const report = {
    suite: 'linear_buckling_lba',
    generated_at: new Date().toISOString(),
    node: process.version,
    method: {
      eigenproblem: '(K + λ·Kg)φ = 0；B=-Kff⁻¹Kgff 幂迭代，Rayleigh 商，λ_cr=1/μ',
      kg_element: '(N0/L)·(G − b·bᵀ)，b=[−c;c]（corotational 桁架切线的几何部分；非 TL 公式 (N0/L)·G）',
      sign_convention: 'N0 拉力为正；压杆 N0<0 使 Kg 负定方向贡献屈曲',
      reproducibility: '确定性 LCG 种子（C1=777, C2=90210），无随机数库',
    },
    constants: { E_MPA, I_min_mm4: I_MIN, A_mm2: A_MM2, g: G_MS2, euler_b7_frozen_N: EULER_B7_N },
    gates, cases, all_pass: allPass,
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lba-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  const c2 = cases.find(c => c.id === 'C2');
  if (c2) console.log(`整塔全局分岔 λ_sys=${c2.lambda_cr.toFixed(4)}（临界荷载 ${c2.critical_load_N.toFixed(2)} N）| 逐杆 Euler 筛查 λ_member=${c2.member_screening_lambda.toFixed(4)}（参考荷载下${c2.member_screening_breach_under_reference ? '已超限' : '未超限'}）| 诊断比值 ${c2.system_over_member_ratio_diagnostic.toFixed(2)} | 迭代 ${c2.iterations}`);
  for (const c1 of cases.filter(c => c.id.startsWith('C1_'))) {
    console.log(`${c1.id} 三脚分岔: 解析=${c1.analytic.P_cr_vertical_N.toFixed(4)} N, LBA=${c1.lba_lambda_cr_N.toFixed(4)} N, rel_err=${c1.rel_err.toExponential(2)}, z 占比=${c1.apex_z_dominance.toFixed(4)}`);
  }
  console.log('报告:', 'server/verify/results/lba-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
