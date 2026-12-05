/* 结构模型：与旧版 design.html 同口径（nodes / bars / fixed_nodes / load_nodes）。
 * 坐标单位 mm，z 轴竖直向上。 */

export type Vec3 = { x: number; y: number; z: number };

export type ModelNode = Vec3 & {
  id: string;
  fixed?: boolean;   // 柱脚约束（旧版 fixed_nodes）
  hang?: string;     // 挂点所属工况键（旧版 load_nodes）
};

export type ModelBar = {
  id: string;
  n1: string;
  n2: string;
  group: string;     // column / ring / brace / arm_cone / arm_tie
  section: string;   // 2x2 / 3x3 / 6x1 ...
};

export type Model = {
  nodes: ModelNode[];
  bars: ModelBar[];
};

export type Selection =
  | { kind: 'none' }
  | { kind: 'node'; id: string }
  | { kind: 'bar'; id: string };

export type ViewState = {
  yaw: number;    // 绕 z 轴旋转（度）
  pitch: number;  // 仰角（度，0=正视，90=俯视）
  zoom: number;
  panX: number;   // 屏幕像素
  panY: number;
};

export type ViewPreset = 'iso' | 'front' | 'side' | 'top';

export const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number }> = {
  iso: { yaw: 45, pitch: 30 },
  front: { yaw: 0, pitch: 0 },
  side: { yaw: 90, pitch: 0 },
  top: { yaw: 0, pitch: 90 },
};
