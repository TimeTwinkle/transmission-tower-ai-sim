/* 通用格构编译器：包络 → 四柱 + 环 + 每节间 X 撑 + 横担三角桁架。
 * 不写死任何赛题数值；层数、塔高、收分、横担位置全部来自 Envelope。
 * 产物走 generic 结构通道实算（云端内核零内置几何）。 */
import type { Envelope } from './envelope';
import type { Model, ModelBar, ModelNode } from './types';

const round = (v: number) => Math.round(v * 100) / 100;

export function buildLattice(env: Envelope, sectionOverride?: string): Model {
  const H = Number.isFinite(env.heightMm) && env.heightMm > 0 ? env.heightMm : 1;
  const baseHalf = Number.isFinite(env.baseHalfMm) && env.baseHalfMm > 0 ? env.baseHalfMm : 1;
  const topHalf = Number.isFinite(env.topHalfMm) && env.topHalfMm >= 0 ? env.topHalfMm : 0;
  const taper = (baseHalf - topHalf) / H;
  const half = (z: number) => Math.max(1, baseHalf - taper * z);
  const levels = Number.isFinite(env.levels) ? Math.max(2, Math.min(30, Math.round(env.levels))) : 4;
  const section = sectionOverride || env.section || '2x2';

  const nodes: ModelNode[] = [];
  const bars: ModelBar[] = [];
  const idx: Record<string, string> = {};
  let nodeSeq = 0;
  let barSeq = 0;

  const addNode = (key: string, x: number, y: number, z: number, extra: Partial<ModelNode> = {}) => {
    const id = `n${nodeSeq++}`;
    idx[key] = id;
    nodes.push({ id, x: round(x), y: round(y), z: round(z), ...extra });
    return id;
  };
  const addBar = (a: string, b: string, group: string) => {
    if (!idx[a] || !idx[b] || a === b) return;
    bars.push({ id: `b${String(barSeq++).padStart(3, '0')}`, n1: idx[a], n2: idx[b], group, section });
  };

  /* 层标高：均匀 + 强制插入横担底/顶标高，保证挂点落在节点上 */
  const zSet = new Set<number>();
  for (let k = 0; k <= levels; k += 1) zSet.add(round((H * k) / levels));
  const armZ = Number.isFinite(env.armZmm) ? Math.min(Math.max(env.armZmm, 1), H - 1) : H * 2 / 3;
  zSet.add(round(armZ));
  const armHalf = Number.isFinite(env.armHalfMm) ? env.armHalfMm : 0;
  const armH = Number.isFinite(env.armHeightMm) && env.armHeightMm > 0 ? env.armHeightMm : 0;
  const hasArm = armHalf > 0;
  if (hasArm && armH > 0) zSet.add(round(Math.min(H, armZ + armH)));
  const zs = Array.from(zSet).sort((a, b) => a - b);

  const corners: Array<[number, number]> = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  zs.forEach((z, zi) => {
    const a = half(z);
    corners.forEach(([sx, sy], ci) => {
      addNode(`L${zi}_${ci}`, sx * a, sy * a, z, { fixed: zi === 0 });
    });
  });

  for (let zi = 0; zi < zs.length - 1; zi += 1) {
    for (let ci = 0; ci < 4; ci += 1) {
      const cj = (ci + 1) % 4;
      addBar(`L${zi}_${ci}`, `L${zi + 1}_${ci}`, 'column');
      addBar(`L${zi}_${ci}`, `L${zi + 1}_${cj}`, 'brace');
      addBar(`L${zi}_${cj}`, `L${zi + 1}_${ci}`, 'brace');
    }
  }
  zs.forEach((_, zi) => {
    for (let ci = 0; ci < 4; ci += 1) addBar(`L${zi}_${ci}`, `L${zi}_${(ci + 1) % 4}`, 'ring');
  });

  if (!hasArm) return { nodes, bars };

  const zB = round(armZ);
  const zT = round(Math.min(H, armZ + Math.max(armH, 1)));
  const ziB = zs.findIndex((z) => Math.abs(z - zB) < 1e-6);
  const ziT = zs.findIndex((z) => Math.abs(z - zT) < 1e-6);

  ([-1, 1] as const).forEach((side) => {
    const tag = side > 0 ? 'R' : 'L';
    const tipB = addNode(`${tag}tipB`, side * armHalf, 0, zB, { hang: 'load' });
    const tipT = addNode(`${tag}tipT`, side * armHalf, 0, zT);
    const rootB = addNode(`${tag}rootB`, side * half(zB), 0, zB);
    const rootT = addNode(`${tag}rootT`, side * half(zT), 0, zT);

    addBar(`${tag}rootB`, `${tag}tipB`, 'arm_cone');
    addBar(`${tag}rootT`, `${tag}tipT`, 'arm_cone');
    addBar(`${tag}rootB`, `${tag}tipT`, 'arm_tie');
    addBar(`${tag}rootT`, `${tag}tipB`, 'arm_tie');
    addBar(`${tag}tipB`, `${tag}tipT`, 'arm_tie');

    /* 与塔身四角三角化，避免平面机构 */
    const ciA = side > 0 ? 0 : 2;
    const ciB = side > 0 ? 1 : 3;
    if (ziB >= 0) {
      addBar(`${tag}rootB`, `L${ziB}_${ciA}`, 'arm_tie');
      addBar(`${tag}rootB`, `L${ziB}_${ciB}`, 'arm_tie');
      addBar(`${tag}tipB`, `L${ziB}_${ciA}`, 'arm_tie');
      addBar(`${tag}tipB`, `L${ziB}_${ciB}`, 'arm_tie');
    }
    if (ziT >= 0) {
      addBar(`${tag}rootT`, `L${ziT}_${ciA}`, 'arm_tie');
      addBar(`${tag}rootT`, `L${ziT}_${ciB}`, 'arm_tie');
      addBar(`${tag}tipT`, `L${ziT}_${ciA}`, 'arm_tie');
      addBar(`${tag}tipT`, `L${ziT}_${ciB}`, 'arm_tie');
    }
  });

  return { nodes, bars };
}
