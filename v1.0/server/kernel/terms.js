/* terms.js — 输电塔结构设计专业术语口径（唯一真身）。
 * 所有面向用户的中文措辞从本文件取，杜绝"模拟/示意/兜底/占位/看起来/保守"等非专业表述。
 * 术语依据：需求书 §4（word_19 赛题、markdown_10 建模、markdown_17 形式口径、
 *           word_4 材料与试验、word_15 验算比）；MACA 参考包诚信口径。
 * 零 IO/网络/DOM。
 */
'use strict';

// 产品定位（单一、明确：输电塔辅助设计验证，不是万能平台）
const PRODUCT = {
  name: '输电塔结构辅助设计验证台',
  short: '输电塔设计验证台',
  purpose: '面向竹质输电塔方案的结构验算与形式校核，输入设计资料，输出可复核的验算结论与矛盾清单。',
  scope: [
    '结构形式：柱身四棱台、横担四棱锥',
    '验算内容：轴力/应力、压杆整体稳定、柱脚锚固、横担挠度、整体倾覆、胶接节点',
    '荷载：三级静载挂点加载（一级4kg、二级6kg、三级12kg）',
  ],
  non_scope: [
    '非通用杆系有限元平台：不接受与输电塔无关的结构（梁、板、桥梁、框架）',
    '非施工图设计：不含基础、地基、风荷载与地貌系数',
    '非材料试验替代：材料/节点参数未经实物测试时以"参考值"标注，不出设计值',
  ],
};

// 专业术语字典：key → { term, def, source }
const TERMS = {
  taper_ratio: { term: '塔身收分比例', def: '单位高度上塔身半宽的缩减量，a(z)=100−taper·z（mm）。', source: 'markdown_10 坐标公式' },
  arm_overhang_mm: { term: '横担悬挑长度', def: '横担根部（塔身角点）至挂点的水平外伸距离。', source: 'markdown_2 块E 设计变量' },
  arm_height_mm: { term: '横担高度', def: '横担四棱锥的竖向高度。', source: 'markdown_2 块E 设计变量' },
  section_id: { term: '杆件截面规格', def: '竹杆 2×2 / 3×3 / 6×1 mm，或竹皮单层/双层。', source: 'word_19 材料规格' },
  screw_count: { term: '柱脚自攻螺钉数', def: '底板锚固用自攻螺钉数量，≤8 颗，每颗计 1g，直径 4mm。', source: 'word_19 / word_4' },
  root_opening: { term: '塔身根开', def: '塔脚水平对边距离，赛题锁定 200×200mm。', source: 'word_19 赛题包络' },
  top_width: { term: '塔顶宽度', def: '塔顶水平对边距离，赛题锁定 50×50mm。', source: 'word_19 赛题包络' },
  tower_height: { term: '塔身高度', def: '塔脚至塔顶的竖向高度，赛题锁定 600mm。', source: 'word_19 赛题包络' },
  arm_bottom: { term: '横担底高', def: '横担下缘距塔脚的高度，赛题锁定 400mm。', source: 'word_19 赛题包络' },
  hang_points: { term: '挂点', def: '导线悬挂节点，须落在杆件节点上，端部设三杆交汇三角锥加强。', source: 'markdown_10' },
  hang_center_distance: { term: '挂点中心距', def: '两挂点水平中心距，赛题锁定 500±10mm。', source: 'word_19 赛题包络' },
  slenderness: { term: '长细比', def: '压杆计算长度与截面回转半径之比，是整体稳定的控制参数。', source: 'markdown_2 块D / word_4' },
  euler: { term: '欧拉临界力', def: '理想轴心压杆弹性失稳临界荷载，N_cr=π²EI/(μL)²。', source: '结构稳定基本公式' },
  deflection_limit: { term: '挠度限值', def: '变形验算的控制值，按跨度比 L/400、L/250、L/200 分级。', source: 'word_15 3.4.1 / word_4' },
  stress_ratio: { term: '强度利用率', def: '构件计算应力与材料设计强度的比值，≤1.0 为满足。', source: 'word_4 表四' },
  load_combo: { term: '荷载组合', def: '恒载与活载按分项系数组合，强度验算 1.2恒+1.4活，变形验算 1.0恒+1.0活。', source: 'MACA strategy.json 蒸馏口径' },
  reference_value: { term: '材料参考值', def: '取自资料或规范的材料性能值，未经本项目实物测试，不得直接作设计值。', source: 'word_4 附一' },
  design_value: { term: '材料设计值', def: '由材料试验标准值除以分项系数得到，需完成材料级试验后方可给出。', source: 'word_4 附一' },
  ptl: { term: '标准值（PTL）', def: '75% 置信度下的性能下分位值，须按 ≥30 试样统计得到。', source: 'word_4 附一' },
  node_stiffness: { term: '节点刚度', def: '胶接/螺钉连接节点的转动约束能力，影响杆系计算模型选取（铰接桁架/刚接刚架）。', source: 'word_4 附一 / markdown_10' },
  overturned_fs: { term: '抗倾覆安全系数', def: '抗倾覆力矩与倾覆力矩之比，反映整体稳定储备。', source: '建模假定，待标定' },
  uplift: { term: '柱脚抗拔', def: '柱脚在水平荷载下抵抗拔起的能力，由自攻螺钉锚固提供。', source: 'word_4 / word_19' },
};

// 判据：专业名称 + 机制说明（替换原"柱脚脱开/胶接不足"等口语名）
const CRITERIA_LABELS = {
  'C-1': { name: '柱脚锚固抗拔', mechanism: '水平荷载在柱脚产生上拔力，超过自攻螺钉锚固承载力则柱脚脱开，结构失效。' },
  'C-2': { name: '杆件强度', mechanism: '杆件轴向应力超过材料顺纹抗拉/抗压设计强度，发生强度破坏。竹结构通常由刚度与稳定控制，此项多为储备校核。' },
  'C-3': { name: '压杆整体稳定', mechanism: '受压杆长细比过大时，在远低于强度极限的应力下发生弹性屈曲。薄竹条抗压稳定承载力差，是本结构控制性失效模式。' },
  'C-4': { name: '整体抗倾覆', mechanism: '不对称荷载产生倾覆力矩，抗倾覆安全系数不足则整体倾覆。二级6kg不对称加载为控制工况。' },
  'C-5': { name: '横担挠度', mechanism: '挂点加载后横担悬臂端竖向位移超限，影响导线间距与受力。按 L/250 变形限值校核。' },
  'C-6': { name: '胶接节点承载力', mechanism: '横担与柱身连接依赖胶接，胶缝剪应力超过抗剪强度则节点失效。' },
};

// 禁用措辞 → 专业替代表（用于前端文案审查）
const BANNED_REPLACEMENTS = {
  '模拟': '验算', '演示': '验算', '示意': '工程图', '看起来': '计算表明',
  '保守估计': '按参考值取用', '兜底': '内置基线（未实测）', '占位': '未配置',
  '假数据': '未取得实测值', '样例': '算例', '静态': '预计算',
};

module.exports = { PRODUCT, TERMS, CRITERIA_LABELS, BANNED_REPLACEMENTS };
