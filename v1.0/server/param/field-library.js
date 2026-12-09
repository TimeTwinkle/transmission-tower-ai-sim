/* server/param/field-library.js
 * 全参量底座 · lattice_tower 标准字段库 v1
 * ---------------------------------------------------------------------
 * 定位：这是「兜底基座」，不是「每次全跑」。五个二级入口按需从中取子集。
 * 为什么要有它：真实 LLM 样本归纳出的 35 条 key 全是句子碎片
 *   （见 server/data/param/field_registry_v1.json），不能直接当字段用。
 *   必须先有稳定字段，再把 LLM / 原文往里映射。
 *
 * 四类判定（唯一口径，勿另立标准）
 *   核心     computable ∧ required ∧ applicable   → 必须拿到，且内核能实算校验
 *   条件核心 computable ∧ ¬required ∧ applicable  → 有条件就取，缺了不阻断
 *   文书类   ¬computable                          → 有价值但无量化影响，只进报告
 *   不适用   ¬applicable                          → 本塔型不涉及，不进候选
 *
 * computable 的准确含义：该参量能进入 NODE 处理链——参与几何生成、参与求解、
 * 参与判据，或可被内核实算校正。纯文本说明（拼装顺序措辞、材料牌号写法）
 * 无法量化处理，记 false。
 * --------------------------------------------------------------------- */
'use strict';

const DIMS = {
  geometry: '几何',
  loads: '荷载',
  material: '材料',
  connection: '连接',
  sequence: '工序',
  criteria: '判据',
  boundary: '边界'
};

function F(id, name_cn, dim, o) {
  if (!DIMS[dim]) throw new Error('未知维度: ' + dim + ' @ ' + id);
  const x = o || {};
  return {
    id,
    name_cn,
    dim,
    aliases: x.a || [],
    unit: x.u || '',
    units: x.us || (x.u ? [x.u] : []),
    computable: x.c !== false,
    required: !!x.r,
    applicable: x.ap || ['lattice'],
    hard_range: x.range || null,
    evidence: x.ev || ['DECLARED', 'SPEC'],
    note: x.n || ''
  };
}

const FIELDS = [
  /* ---------------- 几何 ---------------- */
  F('geom.tower_height', '塔身高度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['塔身的高度', '塔身高度', '塔高', '总高', '结构总高', '塔高为'], r: 1, range: [100, 20000], n: '柱脚底至塔顶' }),
  F('geom.base_width', '底面宽度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['底面为', '底面尺寸', '底面边长', '底宽', '底面对角线', '底面为正方形', '底面正方形'], r: 1, range: [50, 5000] }),
  F('geom.top_width', '顶面宽度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['顶面为', '顶面尺寸', '顶面边长', '顶宽', '顶面正方形'], r: 1, range: [10, 3000] }),
  F('geom.base_shape', '底面形状', 'geometry', { u: '', a: ['底面形状', '底面为正方形', '正方形底面', '正方形'], c: false, r: 1, n: '文书类，只进报告' }),
  F('geom.top_shape', '顶面形状', 'geometry', { u: '', a: ['顶面形状', '顶面为正方形'], c: false }),
  F('geom.layer_count', '节间层数', 'geometry', { u: '层', us: ['层', '个'], a: ['层数', '节间数', '节间层数', '分几层'], r: 1, range: [1, 60] }),
  F('geom.layer_height', '层高', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['层高', '节间高度', '每层高度'], range: [20, 5000] }),
  F('geom.panel_width', '分段宽度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['分段宽度', '分格宽度', '节间宽度'], range: [10, 3000] }),
  F('geom.leg_spacing', '主材间距', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['主材间距', '立柱间距', '柱间距'], range: [10, 3000] }),
  F('geom.leg_slope', '塔身坡度', 'geometry', { u: '', a: ['塔身坡度', '收坡', '坡度'], range: [0, 30] }),
  F('geom.diagonal_angle', '斜材倾角', 'geometry', { u: '°', us: ['°', '度'], a: ['斜材倾角', '斜撑角度', '斜杆角度'], range: [5, 85] }),
  F('geom.brace_pattern', '斜材布置形式', 'geometry', { u: '', a: ['斜材布置', '横隔布置', '斜撑形式', '布置形式'], c: false }),
  F('geom.cross_arm_count', '横担数量', 'geometry', { u: '个', us: ['个', '根', '层'], a: ['横担数量', '横担个数', '几层横担'], range: [0, 12] }),
  F('geom.cross_arm_length', '横担水平总长', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['横担水平方向总长', '横担总长', '横担长度', '横担跨度', '横担水平长度'], r: 1, range: [20, 8000] }),
  F('geom.cross_arm_height', '横担高度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['横担高度', '横担截面高度'], range: [5, 2000] }),
  F('geom.cross_arm_elevation', '横担距地高度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['横担底部距离地面', '横担距地', '横担离地', '横担安装高度', '横担标高'], range: [50, 20000] }),
  F('geom.cross_arm_span', '横担悬挑长度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['横担悬挑', '单侧悬挑', '悬挑长度'], range: [10, 5000] }),
  F('geom.cross_arm_end_pos', '横担端部位置', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['横担端部位置', '横担端点位置', '端部坐标'], range: [-10000, 10000] }),
  F('geom.hanging_point_spacing', '挂载点间距', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['挂载点实测距离', '挂载点距离', '挂载点间距', '挂点间距', '挂载点实测'], r: 1, range: [10, 5000] }),
  F('geom.hanging_point_pos', '挂载点位置', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['挂载点位置', '挂点位置', '挂载位置'], range: [-10000, 10000] }),
  F('geom.base_plate_size', '底板尺寸', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['底板尺寸', '底板规格', '底板边长', '底板（图'], range: [5, 1000] }),
  F('geom.base_plate_thickness', '底板厚度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['底板厚度'], range: [1, 200] }),
  F('geom.base_plate_hole', '底板孔径', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['底板孔径', '底板孔', '孔径'], range: [0.5, 100] }),
  F('geom.member_length', '杆件长度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['杆件长度', '杆长', '构件长度'], range: [10, 10000] }),
  F('geom.member_diameter', '杆件直径', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['杆件直径', '竹条直径', '杆径', '截面直径'], range: [1, 300] }),
  F('geom.member_thickness', '杆件厚度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['杆件厚度', '壁厚', '竹片厚度'], range: [0.5, 100] }),
  F('geom.section_type', '截面形式', 'geometry', { u: '', a: ['截面形式', '截面类型', '截面形状'], c: false }),
  F('geom.section_width', '截面宽度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['截面宽度', '截面宽'], range: [1, 500] }),
  F('geom.section_height', '截面高度', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['截面高度', '截面高'], range: [1, 500] }),
  F('geom.node_count', '节点数', 'geometry', { u: '个', us: ['个'], a: ['节点数', '节点数量'], range: [1, 100000] }),
  F('geom.member_count', '杆件数', 'geometry', { u: '根', us: ['根', '个'], a: ['杆件数', '杆件数量', '单元数'], range: [1, 200000] }),
  F('geom.footprint_area', '占地面积', 'geometry', { u: 'm²', us: ['m²', 'm2', 'mm²', 'cm²'], a: ['占地面积', '投影面积'], range: [0, 1000] }),
  F('geom.clearance', '电气间隙', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['电气间隙', '安全间隙', '绝缘间隙'], range: [10, 5000] }),
  F('geom.foundation_depth', '基础埋深', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['基础埋深', '埋深'], range: [0, 5000] }),
  F('geom.foundation_size', '基础尺寸', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['基础尺寸', '基础边长'], range: [10, 3000] }),
  F('geom.ground_clearance', '对地净空', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['对地净空', '离地净空', '净空高度'], range: [0, 20000] }),
  F('geom.guy_count', '拉线数量', 'geometry', { u: '根', us: ['根'], a: ['拉线数量', '拉线根数'], range: [0, 24] }),
  F('geom.guy_radius', '拉线半径', 'geometry', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['拉线半径', '拉线锚固半径'], range: [100, 50000] }),

  /* ---------------- 荷载 ---------------- */
  F('load.weight_per_unit', '单个荷载重量', 'loads', { u: 'kg', us: ['kg', 'g', 't', 'N'], a: ['每个砝码重量', '砝码重量', '每个砝码', '单个砝码', '挂载砝码', '砝码质量', '每个横担端部'], r: 1, range: [0.01, 500] }),
  F('load.total_weight', '荷载总重', 'loads', { u: 'kg', us: ['kg', 'g', 't', 'N'], a: ['荷载总重', '总重', '总荷载', '总质量', '一级荷载总重', '二级荷载总重'], r: 1, range: [0.01, 5000] }),
  F('load.load_stage_count', '荷载级数', 'loads', { u: '级', us: ['级', '个'], a: ['荷载级数', '加载级数', '分级加载', '一级荷载', '二级荷载'], r: 1, range: [1, 10] }),
  F('load.symmetric_pattern', '对称加载方式', 'loads', { u: '', a: ['对称挂载', '对称加载', '对称布置'], range: null }),
  F('load.asymmetric_ratio', '不对称加载比例', 'loads', { u: '', a: ['不对称挂载', '不对称加载', '单边加载', '额外再挂', '一边'], range: [0, 10] }),
  F('load.extra_weight', '额外附加重量', 'loads', { u: 'kg', us: ['kg', 'g', 't', 'N'], a: ['额外再挂', '额外增加', '附加荷载', '附加重量'], range: [0, 500] }),
  F('load.hold_time', '持荷时间', 'loads', { u: 's', us: ['s', 'min', 'h'], a: ['持荷', '持载时间', '保持时间', '持荷时间'], r: 1, range: [0, 86400] }),
  F('load.unload_time', '卸载时间', 'loads', { u: 's', us: ['s', 'min', 'h'], a: ['卸载时间', '卸载用时'], range: [0, 86400] }),
  F('load.load_point_count', '加载点数量', 'loads', { u: '个', us: ['个', '处'], a: ['加载点数量', '挂载点数量', '加载点数'], range: [1, 64] }),
  F('load.disc_diameter', '砝码直径', 'loads', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['砝码直径', '圆盘直径', '直径'], range: [1, 1000] }),
  F('load.disc_thickness', '砝码厚度', 'loads', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['砝码厚度', '圆盘厚度', '厚度'], range: [1, 500] }),
  F('load.wind_speed', '基本风速', 'loads', { u: 'm/s', us: ['m/s', 'm·s-1'], a: ['基本风速', '设计风速', '风速'], range: [0, 80] }),
  F('load.wind_pressure', '基本风压', 'loads', { u: 'kN/m²', us: ['kN/m²', 'kN/m2', 'Pa', 'kPa'], a: ['基本风压', '风压'], range: [0, 5] }),
  F('load.ice_thickness', '覆冰厚度', 'loads', { u: 'mm', us: ['mm', 'cm'], a: ['覆冰厚度', '冰厚'], range: [0, 100] }),
  F('load.wire_tension', '导线张力', 'loads', { u: 'N', us: ['N', 'kN'], a: ['导线张力', '断线张力', '张力'], range: [0, 200000] }),
  F('load.dead_load', '恒载', 'loads', { u: 'kg', us: ['kg', 'N', 'kN'], a: ['恒载', '自重', '结构自重'], range: [0, 10000] }),
  F('load.live_load', '活载', 'loads', { u: 'kg', us: ['kg', 'N', 'kN'], a: ['活载', '活荷载'], range: [0, 10000] }),
  F('load.seismic_coeff', '地震影响系数', 'loads', { u: '', a: ['地震影响系数', '抗震系数', '地震系数'], range: [0, 2] }),
  F('load.load_combination', '荷载组合', 'loads', { u: '', a: ['荷载组合', '组合系数', '工况组合'], c: false }),
  F('load.eccentricity', '偏心距', 'loads', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['偏心距', '偏心'], range: [0, 2000] }),

  /* ---------------- 材料 ---------------- */
  F('mat.density', '密度', 'material', { u: 'g/cm³', us: ['g/cm³', 'g/cm3', 'kg/m³', 'kg/m3'], a: ['密度', '材料密度', '容重'], r: 1, range: [0.1, 25] }),
  F('mat.tensile_strength', '抗拉强度', 'material', { u: 'MPa', us: ['MPa', 'GPa', 'kPa'], a: ['顺纹抗拉强度', '抗拉强度', '拉伸强度'], r: 1, range: [0.1, 2000] }),
  F('mat.compressive_strength', '抗压强度', 'material', { u: 'MPa', us: ['MPa', 'GPa', 'kPa'], a: ['顺纹抗压强度', '抗压强度', '压缩强度'], r: 1, range: [0.1, 2000] }),
  F('mat.elastic_modulus', '弹性模量', 'material', { u: 'GPa', us: ['GPa', 'MPa'], a: ['弹性模量', '杨氏模量', 'E='], r: 1, range: [0.01, 500] }),
  F('mat.shear_strength', '抗剪强度', 'material', { u: 'MPa', us: ['MPa', 'GPa', 'kPa'], a: ['抗剪强度', '剪切强度'], range: [0.01, 1000] }),
  F('mat.bending_strength', '抗弯强度', 'material', { u: 'MPa', us: ['MPa', 'GPa', 'kPa'], a: ['抗弯强度', '弯曲强度'], range: [0.01, 2000] }),
  F('mat.poisson_ratio', '泊松比', 'material', { u: '', a: ['泊松比', '横向变形系数'], range: [0, 0.5] }),
  F('mat.yield_strength', '屈服强度', 'material', { u: 'MPa', us: ['MPa', 'GPa'], a: ['屈服强度', '屈服点'], range: [1, 2000] }),
  F('mat.allowable_stress', '容许应力', 'material', { u: 'MPa', us: ['MPa', 'GPa'], a: ['容许应力', '许用应力'], range: [0.01, 2000] }),
  F('mat.material_type', '材料类型', 'material', { u: '', a: ['集成竹材', '竹材', '材料类型', '材料种类', '木材', '钢材'], c: false, r: 1 }),
  F('mat.material_grade', '材料牌号', 'material', { u: '', a: ['材料牌号', '牌号', '型号'], c: false }),
  F('mat.moisture_content', '含水率', 'material', { u: '%', us: ['%'], a: ['含水率', '含水'], range: [0, 100] }),
  F('mat.safety_factor', '材料安全系数', 'material', { u: '', a: ['材料安全系数', '安全系数'], r: 1, range: [1, 10] }),
  F('mat.damping_ratio', '阻尼比', 'material', { u: '', a: ['阻尼比'], range: [0, 0.5] }),
  F('mat.thermal_expansion', '线膨胀系数', 'material', { u: '1/℃', us: ['1/℃'], a: ['线膨胀系数', '热膨胀系数'], range: [0, 0.001] }),

  /* ---------------- 连接 ---------------- */
  F('conn.screw_diameter', '自攻螺丝直径', 'connection', { u: 'mm', us: ['mm', 'cm'], a: ['自攻螺丝直径', '螺丝直径', '螺钉直径', '柱脚需通过直径', '通过直径'], r: 1, range: [0.5, 50] }),
  F('conn.screw_count', '自攻螺丝数量', 'connection', { u: '个', us: ['个', '颗'], a: ['自攻螺丝数量', '螺丝数量', '螺钉数量', '螺丝个数', '不得大于'], r: 1, range: [0, 200] }),
  F('conn.screw_length', '螺丝长度', 'connection', { u: 'mm', us: ['mm', 'cm'], a: ['螺丝长度', '螺钉长度'], range: [1, 500] }),
  F('conn.bolt_grade', '螺栓等级', 'connection', { u: '', a: ['螺栓等级', '螺栓性能等级'], c: false }),
  F('conn.bolt_diameter', '螺栓直径', 'connection', { u: 'mm', us: ['mm', 'cm'], a: ['螺栓直径', '螺栓规格'], range: [1, 100] }),
  F('conn.glue_type', '胶水类型', 'connection', { u: '', a: ['502胶水', '胶水类型', '胶粘剂', '胶水'], c: false }),
  F('conn.glue_weight', '胶水重量', 'connection', { u: 'g', us: ['g', 'kg', 'ml'], a: ['胶水重量', '胶水规格', '胶水4瓶'], range: [0, 5000] }),
  F('conn.glue_volume', '胶水体积', 'connection', { u: 'ml', us: ['ml', 'L'], a: ['胶水体积', '胶水容量'], range: [0, 5000] }),
  F('conn.bond_length', '胶接长度', 'connection', { u: 'mm', us: ['mm', 'cm'], a: ['胶接长度', '搭接长度'], range: [0, 2000] }),
  F('conn.bond_area', '胶接面积', 'connection', { u: 'mm²', us: ['mm²', 'cm²', 'm²'], a: ['胶接面积', '粘接面积'], range: [0, 1e6] }),
  F('conn.joint_efficiency', '接头效率', 'connection', { u: '', a: ['接头效率', '连接效率'], range: [0, 1] }),
  F('conn.weld_size', '焊缝尺寸', 'connection', { u: 'mm', us: ['mm'], a: ['焊缝尺寸', '焊脚尺寸'], range: [0, 50] }),
  F('conn.plate_thickness', '连接板厚', 'connection', { u: 'mm', us: ['mm', 'cm'], a: ['连接板厚', '节点板厚'], range: [0.5, 100] }),
  F('conn.bamboo_strip_count', '竹条数量', 'connection', { u: '根', us: ['根', '个'], a: ['集成竹材', '竹条数量', '竹片数量', '竹条根数'], r: 1, range: [0, 500] }),

  /* ---------------- 工序 ---------------- */
  F('seq.assembly_order', '拼装顺序', 'sequence', { u: '', a: ['拼装顺序', '组装顺序', '安装顺序'], c: false }),
  F('seq.stage_count', '拼装阶段数', 'sequence', { u: '段', us: ['段', '步', '个'], a: ['拼装阶段数', '施工阶段数', '分几步'], range: [1, 60] }),
  F('seq.curing_time', '固化时间', 'sequence', { u: 'h', us: ['h', 'min', 's'], a: ['固化时间', '养护时间', '胶接固化'], range: [0, 720] }),
  F('seq.test_stage', '测试阶段', 'sequence', { u: '', a: ['测试阶段', '试验阶段', '加载阶段'], c: false }),
  F('seq.unload_sequence', '卸载顺序', 'sequence', { u: '', a: ['卸载顺序', '卸载步骤'], c: false }),
  F('seq.mount_side', '挂载方向', 'sequence', { u: '', a: ['挂载方向', '加载方向', '挂载侧'], c: false }),
  F('seq.symmetry_req', '对称性要求', 'sequence', { u: '', a: ['对称性要求', '对称要求'], c: false }),
  F('seq.preload', '预加载', 'sequence', { u: 'kg', us: ['kg', 'N'], a: ['预加载', '预压'], range: [0, 1000] }),
  F('seq.temp_condition', '环境温度', 'sequence', { u: '℃', us: ['℃', 'C'], a: ['环境温度', '温度条件', '温度'], range: [-40, 80] }),
  F('seq.humidity', '环境湿度', 'sequence', { u: '%', us: ['%'], a: ['环境湿度', '湿度'], range: [0, 100] }),
  F('seq.crew_count', '队伍人数', 'sequence', { u: '人', us: ['人'], a: ['队伍人数', '每队', '人数'], range: [1, 50] }),
  F('seq.step_duration', '单步用时', 'sequence', { u: 's', us: ['s', 'min', 'h'], a: ['单步用时', '每步用时'], range: [0, 86400] }),

  /* ---------------- 判据 ---------------- */
  F('crit.deflection_limit', '挠度限值', 'criteria', { u: 'mm', us: ['mm', 'L/n'], a: ['挠度限值', '允许挠度', '挠度'], r: 1, range: [0, 2000] }),
  F('crit.stress_limit', '应力限值', 'criteria', { u: 'MPa', us: ['MPa'], a: ['应力限值', '允许应力', '应力比'], r: 1, range: [0.01, 2000] }),
  F('crit.stability_limit', '稳定限值', 'criteria', { u: '', a: ['稳定限值', '稳定系数', '屈曲荷载'], range: [0, 100] }),
  F('crit.overturning_factor', '抗倾覆系数', 'criteria', { u: '', a: ['抗倾覆系数', '抗倾覆'], r: 1, range: [1, 20] }),
  F('crit.safety_factor_req', '要求安全系数', 'criteria', { u: '', a: ['要求安全系数', '安全系数要求', '安全系数'], r: 1, range: [1, 10] }),
  F('crit.displacement_allow', '允许位移', 'criteria', { u: 'mm', us: ['mm', 'cm'], a: ['允许位移', '位移限值'], r: 1, range: [0, 500] }),
  F('crit.penalty_rule', '罚分规则', 'criteria', { u: '分', us: ['分'], a: ['罚分', '扣分', '罚系数'], r: 1, range: [0, 1000] }),
  F('crit.tolerance', '尺寸容差', 'criteria', { u: 'mm', us: ['mm', 'cm'], a: ['超出', '容差', '公差', '可略微压线', '压线'], r: 1, range: [0, 200] }),
  F('crit.test_pass', '合格判定', 'criteria', { u: '', a: ['合格判定', '判定标准', '是否合格', '通过标准'], c: false }),
  F('crit.score_rule', '评分规则', 'criteria', { u: '', a: ['评分规则', '得分规则', '评分标准'], c: false }),
  F('crit.dimension_penalty', '超限罚则', 'criteria', { u: '分', us: ['分'], a: ['尺寸超限罚分', '超出罚分', '超限扣分'], range: [0, 1000] }),

  /* ---------------- 边界 ---------------- */
  F('bnd.support_condition', '支座条件', 'boundary', { u: '', a: ['支座条件', '边界条件', '支承条件'], c: false, r: 1 }),
  F('bnd.fixed_nodes', '固定节点', 'boundary', { u: '个', us: ['个'], a: ['固定节点', '支座节点', '柱脚固定'], r: 1, range: [0, 100] }),
  F('bnd.ground_condition', '地面条件', 'boundary', { u: '', a: ['地面条件', '地基条件', '地面摩擦'], c: false }),
  F('bnd.attachment_point', '固定方式', 'boundary', { u: '', a: ['固定方式', '锚固方式', '固定点'], c: false }),
  F('bnd.size_limit', '外形尺寸限制', 'boundary', { u: 'mm', us: ['mm', 'cm', 'm'], a: ['尺寸限制', '外廓限制', '外形限制', '不得超过'], r: 1, range: [0, 20000] }),
  F('bnd.weight_limit', '总重量限制', 'boundary', { u: 'kg', us: ['kg', 'g'], a: ['总重量限制', '重量限制', '质量上限'], range: [0, 10000] })
];

const BY_ID = new Map(FIELDS.map((f) => [f.id, f]));

function all() { return FIELDS.slice(); }
function byId(id) { return BY_ID.get(id) || null; }
function byDim(dim) { return FIELDS.filter((f) => f.dim === dim); }

/* 四类判定：核心 / 条件核心 / 文书类 / 不适用 */
function classify(f, towerType) {
  const t = towerType || 'lattice';
  if (f.applicable.indexOf(t) < 0 && f.applicable.indexOf('all') < 0) return 'na';
  if (f.computable && f.required) return 'core';
  if (f.computable && !f.required) return 'conditional';
  return 'document';
}

function stats() {
  const out = { total: FIELDS.length, by_dim: {}, by_class: { core: 0, conditional: 0, document: 0, na: 0 }, required: 0 };
  for (const f of FIELDS) {
    out.by_dim[f.dim] = (out.by_dim[f.dim] || 0) + 1;
    out.by_class[classify(f)] += 1;
    if (f.required) out.required += 1;
  }
  return out;
}

module.exports = { DIMS, FIELDS, all, byId, byDim, classify, stats };
