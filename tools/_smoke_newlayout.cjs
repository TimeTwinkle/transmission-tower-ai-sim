/* 冒烟回归：web-v05 唯一 UI 布局全链路（API / 静态 / V&V / 审计 / 基准数值）。需先 node start.js（8899）。 */
'use strict';
(async () => {
  const get = async (u) => { const r = await fetch(u); return { s: r.status, t: (await r.text()).slice(0, 60).replace(/\n/g, ' ') }; };
  console.log('8899 /api/vv-report/            :', JSON.stringify(await get('http://127.0.0.1:8899/api/vv-report/')));
  console.log('8899 /api/vv-report/assets/charts.js :', (await get('http://127.0.0.1:8899/api/vv-report/assets/charts.js')).s);
  console.log('8899 /api/builtin-cases text   :', (await get('http://127.0.0.1:8899/api/builtin-cases/hehai-2026-tower/text')).s);
  console.log('8899 / (SPA)                   :', (await get('http://127.0.0.1:8899/')).t.slice(0, 22));
  console.log('8899 /console (SPA 回退)        :', (await get('http://127.0.0.1:8899/console')).t.slice(0, 22));
  console.log('8910 /api/audit                :', (await get('http://127.0.0.1:8910/api/audit?limit=1')).s);
  const body = JSON.stringify({
    schema_version: '1.0', case_id: 'smoke', solver: 'formula',
    structure: { preset: 'transmission_tower', design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '2x2', screw_count: 8 } },
    material: { material_id: 'bamboo', E_GPa: 6, density_g_cm3: 0.8, poisson_ratio: 0.3, tensile_MPa: 60, compressive_MPa: 30, sections: { '2x2': { A_mm2: 4, I_min_mm4: 4 / 3, b_mm: 2 } } },
    criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: [] },
    custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'smoke' },
  });
  const d = await (await fetch('http://127.0.0.1:8899/api/solve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
  const c3 = (d.criteria || []).find((c) => c.id === 'C-3');
  console.log('8899 /api/solve C-3 ratio      :', c3 && c3.ratio, '| provenance:', !!(d.provenance && d.provenance.kernel_sha));
  const s = await (await fetch('http://127.0.0.1:8899/api/supabase/health')).json();
  console.log('8899 /api/supabase/health     :', s.reachable === false ? '云端不可达（如实回报）' : JSON.stringify(s).slice(0, 80));
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
