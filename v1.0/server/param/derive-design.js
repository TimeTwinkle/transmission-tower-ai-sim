/* server/param/derive-design.js
 * 设计变量不能空想：凡能从原文约束反推的，就反推；反推不出来的，交给实算并明说。
 * ---------------------------------------------------------------------
 * 依据的是 towerGen.js 的真实几何规则（不是我们自己编的口径）：
 *   · 横担在倒数第二层：z_arm = H·(n−1)/n，n = layers × bay        （towerGen.js:245,246,304-305）
 *   · 横担端部：x = ±(top/2 + arm)，即横担总长 = top + 2·arm         （towerGen.js:306,307）
 *
 * 可反推：arm、levels、layers、bay
 * 不可反推：section —— 截面只能由六判据实算选出，几何上推不出来，这里明确返回 null
 */
'use strict';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {object} p 案例参数（已是标准单位：mm）
 *   { tower_height, base_width, top_width, cross_arm_length,
 *     cross_arm_elevation, hanging_point_spacing }
 * @param {object} [cur] 当前页面用的设计变量，用于冲突比对 { layers, bay, arm, section }
 */
function deriveDesignVars(p, cur) {
  const H = num(p.tower_height);
  const B = num(p.base_width);
  const T = num(p.top_width);
  const armTotal = num(p.cross_arm_length);
  const zArm = num(p.cross_arm_elevation);

  const out = { derived: {}, unable: [], conflicts: [], notes: [] };

  /* ---- 1. 横担悬挑：arm = (横担总长 − 顶宽) / 2 ----
   * 与 towerGen 真实几何规则一致：横担端部 x = ±(top/2 + arm)，即从顶面边缘伸出。
   * 真件验证：225 → 挂点 500（正确）；200 → 挂点 450（错误）。
   * 注意：这不是"从横担高度处塔身表面"口径（那会得 200），towerGen 用的是顶宽。 */
  if (armTotal != null && T != null) {
    const arm = (armTotal - T) / 2;
    if (arm > 0) {
      out.derived.arm = {
        value: Math.round(arm * 10) / 10,
        unit: 'mm',
        rule: 'arm = (横担总长 − 顶宽) / 2（towerGen 从顶面边缘伸出）',
        from: ['geom.cross_arm_length', 'geom.top_width'],
        evidence: 'DECLARED'
      };
    } else {
      out.notes.push('横担总长 ' + armTotal + ' 不大于顶宽 ' + T + '，无法反推悬挑，按 0 处理');
      out.derived.arm = { value: 0, unit: 'mm', rule: '横担总长为约束上限，悬挑记 0', from: ['geom.cross_arm_length'], evidence: 'DECLARED' };
    }
  } else {
    out.unable.push('arm：缺 横担总长 或 顶宽');
  }

  /* ---- 2. 层数：横担在倒数第二层 → n = H / (H − z_arm) ---- */
  if (H != null && zArm != null && H > zArm) {
    const nExact = H / (H - zArm);
    const n = Math.max(2, Math.min(24, Math.round(nExact)));
    out.derived.levels = {
      value: n,
      unit: '层间数',
      rule: 'n = 塔高 / (塔高 − 横担距地)，横担固定在第 n−1 个标高',
      from: ['geom.tower_height', 'geom.cross_arm_elevation'],
      evidence: 'DECLARED',
      exact: Math.round(nExact * 100) / 100,
      realized_z: Math.round((H * (n - 1) / n) * 10) / 10
    };
    if (Math.abs(nExact - n) > 0.05) {
      out.notes.push('n 取整后有偏差：理论 ' + nExact.toFixed(2) + ' → 实取 ' + n +
        '，横担标高变为 ' + (H * (n - 1) / n).toFixed(1) + ' mm（原文 ' + zArm + ' mm）');
    }
  } else if (H != null && zArm == null) {
    /* 没有横担标高时退一步：按节间高约等于底宽一半估，标为近似 */
    if (B != null) {
      const n = Math.max(2, Math.min(24, Math.round(H / (B / 2))));
      out.derived.levels = {
        value: n, unit: '层间数',
        rule: '近似：节间高 ≈ 底宽/2（原文未给横担标高）',
        from: ['geom.tower_height', 'geom.base_width'],
        evidence: 'APPROX'
      };
    } else {
      out.unable.push('levels：缺 横担距地 与 底宽，无法反推');
    }
  } else if (H != null && zArm != null) {
    out.unable.push('levels：横担距地 ' + zArm + ' 不小于塔高 ' + H + '，几何上不成立');
  } else {
    out.unable.push('levels：缺 塔高');
  }

  /* ---- 3. 分格：n ≤ 18 时取 1；否则拆到每面 2 格 ---- */
  if (out.derived.levels) {
    const n = out.derived.levels.value;
    const bay = n <= 18 ? 1 : 2;
    out.derived.bay = { value: bay, unit: '格/面', rule: '层间数 ≤18 取 1，超过则每面分 2 格', from: [], evidence: 'APPROX' };
    out.derived.layers = { value: Math.max(2, Math.round(n / bay)), unit: '层', rule: 'layers = 层间数 / bay', from: [], evidence: 'APPROX' };
  } else {
    out.unable.push('bay / layers：上游层间数未定');
  }

  /* ---- 4. 截面：几何反推不出来，只能实算选 ---- */
  out.unable.push('section：截面不能由几何反推，必须用六判据实算选出（/api/combo、迭代矩阵）');

  /* ---- 5. 与当前页面值比对 ---- */
  if (cur) {
    for (const k of ['arm', 'layers', 'bay']) {
      const d = out.derived[k];
      if (!d || cur[k] == null) continue;
      const c = num(cur[k]);
      if (c == null) continue;
      if (Math.abs(c - d.value) > 1e-6) {
        out.conflicts.push({
          variable: k,
          derived: d.value,
          current: c,
          rule: d.rule,
          message: '当前值 ' + c + ' 与原文反推 ' + d.value + ' 不一致'
        });
      }
    }
  }
  return out;
}

module.exports = { deriveDesignVars };
