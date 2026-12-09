/* tools/_solve_cloud_e2e.mjs — 云端 tower-solve 内核 E2E（Supabase Edge Function）
 * 目的：验证云端 Deno 内核 solve / simulate / solve-all 与本地 core.mjs 数值一致。
 * 运行：node tools/_solve_cloud_e2e.mjs
 */
const FN = 'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/tower-solve';
const ANON = process.env.SUPABASE_ANON_KEY || '';

const v1Body = {
  schema_version: '1.0',
  case_id: 'hehai-2026-tower/level2',
  solver: 'formula',
  source: 'cloud_e2e',
  structure: {
    preset: 'transmission_tower',
    design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '2x2', screw_count: 8 },
  },
  material: { E_GPa: 6, density_g_cm3: 0.8, poisson_ratio: 0.3, tensile_MPa: 60, compressive_MPa: 30 },
  criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8 },
  custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
};

async function post(path, body) {
  const r = await fetch(FN + '/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { _raw: t.slice(0, 300) }; }
  return { status: r.status, j };
}

function line(t) { console.log('\n===== ' + t + ' ====='); }

line('① GET /health');
{
  const r = await fetch(FN + '/health', { headers: { apikey: ANON, Authorization: 'Bearer ' + ANON } });
  console.log('HTTP', r.status, await r.text());
}

line('② POST /solve（云端数值）');
{
  const { status, j } = await post('solve', v1Body);
  console.log('HTTP', status, '| error:', j.error || '-', j.details ? JSON.stringify(j.details) : '');
  if (!j.error) {
    console.log('hang_center_distance_mm:', j.meta && j.meta.model && j.meta.model.hang_center_distance_mm);
    console.log('deflection_mm:', j.responses && j.responses.deflection_mm, '| member_stress_MPa:', j.responses && j.responses.member_stress_MPa);
    (j.criteria || []).forEach(c => console.log('  ' + c.id + ' ratio=' + c.ratio + ' pass=' + c.pass));
    console.log('failure_sequence:', (j.meta && j.meta.failure_sequence || []).join(' > '));
  }
}

line('③ POST /simulate（云端画布节点/杆件）');
{
  const { status, j } = await post('simulate', v1Body);
  console.log('HTTP', status, '| ok:', j.ok, '| nodes:', (j.nodes || []).length, '| bars:', (j.bars || []).length, '| max_disp_mm:', j.max_disp_mm, '| max_stress_MPa:', j.max_stress_MPa);
}

line('④ POST /solve-all（云端三级工况）');
{
  const body = { ...v1Body, case_id: 'hehai-2026-tower', load_cases: [
    { label: 'L1', kg_left: 2, kg_right: 2 }, { label: 'L2', kg_left: 4, kg_right: 2 }, { label: 'L3', kg_left: 6, kg_right: 6 },
  ] };
  const { status, j } = await post('solve-all', body);
  console.log('HTTP', status);
  Object.keys(j || {}).forEach(k => {
    const r = j[k];
    if (!r || r.error) { console.log('  ' + k + ' ✘', r && r.error); return; }
    const c3 = (r.criteria || []).find(c => c.id === 'C-3');
    console.log('  ' + k + ' | disp=' + (r.responses && r.responses.deflection_mm) + 'mm | σ=' + (r.responses && r.responses.member_stress_MPa) + 'MPa | C-3=' + (c3 && c3.ratio));
  });
}

console.log('\n云端 E2E 完毕。本地基准：hang=500 / disp=1.21271 / σ=6.9758 / C-3=26.2354');
