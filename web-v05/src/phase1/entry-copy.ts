/* 入口页文案常量表（蓝图 v4 §7 逐字值）。
 * 约束：全页零「CAD/DXF」；copy 内零写死数字（判据/变量/工况/页数一律进参考资料区动态数据）。 */
export const ENTRY_COPY = {
  eyebrow: 'AI 辅助输电塔结构设计与仿真',
  h1: '从一份竞赛要求，到一座可验算的塔',
  sub: '任务获取 → 信息解读 → 信息处理 → 信息展示，一站式',
  caps: ['计算书理解', '六判据实算', '云端一键使用'],

  cardDemo: {
    tag: '演示体系',
    title: '内置河海竞赛案例',
    lines: ['零输入 · 章节式只读', '全链路预置结果'],
    cta: '看演示',
    href: '/demo',
  },
  cardCheck: {
    tag: '复核校验',
    title: '已有计算书成品',
    lines: ['把成品计算书导入（PDF / Word / 图片）', '按六判据实算复核：过 / 未过 / 不可判定'],
    cta: '导入计算书',
    href: '/workbench?mode=check',
  },
  cardDesign: {
    tag: '重新设计',
    title: '只有约束文件',
    lines: ['导入约束文件，系统解读规则', '设计塔体并实算，最终出一份计算书'],
    cta: '上传约束文件',
    href: '/workbench?mode=design',
  },

  refTitles: ['判据库', '参数工况', '赛题原件'],
  foot: '标注「建模假定」的判据阈值待标定；本页不承诺分数与评审结论',
  statusNode: 'Node 内核',
  statusSupa: 'Supabase',
} as const;
