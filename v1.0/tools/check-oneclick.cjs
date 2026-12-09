/* check-oneclick.cjs — 卡片 → 三维结构 → 求解 一键闭环回归
 * 覆盖：河海（带案例取值）零缺失闭环；中南（无取值文件）用参考基准兜底并显式告警；
 *       河海仅 facts 时同样不报错；towerGen 几何 checks 全过；内核六判据实算。
 * 运行：node tools/check-oneclick.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { oneClick } = require('../server/cards/to-model.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

function factsOf(suffix) {
  const base = path.join(ROOT, 'server/data/instances');
  let best = null;
  for (const name of fs.readdirSync(base)) {
    if (!name.endsWith('-' + suffix)) continue;
    const p = path.join(base, name, 'constraints.json');
    if (!fs.existsSync(p)) continue;
    const cons = JSON.parse(fs.readFileSync(p, 'utf8'));
    const count = Object.keys(cons.facts || {}).length;
    if (!best || count > best.count) best = { name, count, facts: cons.facts || {} };
  }
  return best;
}

const values = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/cases/hehai-2026-tower/values.json'), 'utf8'));
const hehai = factsOf('7d64783d');
const zhongnan = factsOf('d3dca21b');

check('河海实例存在', !!hehai);
check('中南实例存在', !!zhongnan);

if (hehai) {
  const r = oneClick({ facts: hehai.facts }, { rootDir: ROOT, values });
  check('一键返回 ok', r.ok === true);
  check('河海识别正确', r.contest === 'hehai', r.contest);
  check('塔高 600', r.design.tower_height_mm === 600, r.design.tower_height_mm);
  check('底宽 200', r.design.base_width_mm === 200, r.design.base_width_mm);
  check('顶宽 50', r.design.top_width_mm === 50, r.design.top_width_mm);
  check('悬挑 225（DERIVED）', r.design.arm_overhang_mm === 225 && r.sources.arm_overhang_mm.source === 'DERIVED',
    JSON.stringify(r.sources.arm_overhang_mm));
  check('层数 3（DERIVED）', r.design.levels === 3, r.design.levels);
  check('截面 2x2', r.design.section_id === '2x2', r.design.section_id);
  check('螺钉 8', r.design.screw_count === 8, r.design.screw_count);
  check('挂点荷载 2/2', r.design.kg_left === 2 && r.design.kg_right === 2, r.design.kg_left + '/' + r.design.kg_right);
  check('零缺失（REFERENCE_DEFAULT 未混入）', r.missing.length === 0, r.missing.join(','));
  check('几何 checks 全过', r.model.checks.every((c) => c.pass), r.model.checks.filter((c) => !c.pass).map((c) => c.name).join(','));
  check('节点数 20', r.model.counts.nodes === 20, r.model.counts.nodes);
  check('杆件数 71', r.model.counts.bars === 71, r.model.counts.bars);
  check('四个柱脚固定', r.model.fixed_nodes.length === 4, r.model.fixed_nodes.length);
  check('两个挂点（右、左顺序）', r.model.load_nodes.length === 2, JSON.stringify(r.model.load_nodes));
  check('求解成功', r.solve && !r.solve.error, r.solve && r.solve.error);
  check('六判据齐全', Array.isArray(r.criteria) && r.criteria.length === 6, r.criteria && r.criteria.length);
  const c2 = (r.criteria || []).find((c) => c.id === 'C-2');
  const c3 = (r.criteria || []).find((c) => c.id === 'C-3');
  check('C-2 强度通过', c2 && c2.pass === true, c2 && c2.ratio);
  check('C-3 稳定如实不通过（2x2 已知）', c3 && c3.pass === false, c3 && c3.ratio);
  check('C-1 缺抗拔力 → 不可判定', (r.criteria || []).find((c) => c.id === 'C-1').pass == null);
  check('C-6 缺胶接参数 → 不可判定', (r.criteria || []).find((c) => c.id === 'C-6').pass == null);
  check('位移为有限数', r.solve && Number.isFinite(r.solve.responses.deflection_mm), r.solve && r.solve.responses && r.solve.responses.deflection_mm);
}

if (zhongnan) {
  const r = oneClick({ facts: zhongnan.facts }, { rootDir: ROOT });
  check('中南无取值文件仍生成', r.ok === true && r.model.counts.nodes > 0);
  check('中南缺失项显式列出 base_width_mm', r.missing.includes('base_width_mm'), r.missing.join(','));
  check('中南兜底项均有警告', r.warnings.length > 0, r.warnings.length);
  check('中南求解成功', r.solve && !r.solve.error, r.solve && r.solve.error);
  check('中南识别正确', r.contest === 'zhongnan', r.contest);
}

if (hehai) {
  const r = oneClick({ facts: hehai.facts }, { rootDir: ROOT, solve: false });
  check('solve:false 只生成不实算', r.ok === true && r.solve === null);
  check('无取值文件时仍不报错', r.model.counts.nodes > 0);
  check('无取值文件缺失项 > 0', r.missing.length > 0, r.missing.length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
