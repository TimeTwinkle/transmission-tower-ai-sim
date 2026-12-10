/* 模型编辑操作：与旧版 tower-editor.js 的 patch op 一一对应。
 * move_node / add_node / add_bar / del_node / del_bar / set_section / toggle_foot */
import type { Model, ModelBar, ModelNode } from './types';

export type Op =
  | { op: 'move_node'; id: string; x: number; y: number; z: number }
  | { op: 'add_node'; node: ModelNode }
  | { op: 'add_bar'; bar: ModelBar }
  | { op: 'del_node'; id: string }
  | { op: 'del_bar'; id: string }
  | { op: 'set_section'; ids: string[]; section: string }
  | { op: 'toggle_foot'; id: string };

/** 节点坐标 10mm 吸附（旧版拖节点吸附口径） */
export const SNAP_MM = 10;
export const snap = (v: number) => Math.round(v / SNAP_MM) * SNAP_MM;

export function applyOp(model: Model, op: Op): Model {
  switch (op.op) {
    case 'move_node':
      return {
        ...model,
        nodes: model.nodes.map((n) => (n.id === op.id ? { ...n, x: snap(op.x), y: snap(op.y), z: snap(op.z) } : n)),
      };
    case 'add_node':
      return { ...model, nodes: [...model.nodes, op.node] };
    case 'add_bar':
      return { ...model, bars: [...model.bars, op.bar] };
    case 'del_node': {
      return {
        nodes: model.nodes.filter((n) => n.id !== op.id),
        bars: model.bars.filter((b) => b.n1 !== op.id && b.n2 !== op.id),
      };
    }
    case 'del_bar':
      return { ...model, bars: model.bars.filter((b) => b.id !== op.id) };
    case 'set_section':
      return { ...model, bars: model.bars.map((b) => (op.ids.includes(b.id) ? { ...b, section: op.section } : b)) };
    case 'toggle_foot':
      return { ...model, nodes: model.nodes.map((n) => (n.id === op.id ? { ...n, fixed: !n.fixed } : n)) };
    default:
      return model;
  }
}

export function barLength(model: Model, b: ModelBar): number {
  const a = model.nodes.find((n) => n.id === b.n1);
  const c = model.nodes.find((n) => n.id === b.n2);
  if (!a || !c) return 0;
  return Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z);
}

export function barsOfNode(model: Model, id: string): ModelBar[] {
  return model.bars.filter((b) => b.n1 === id || b.n2 === id);
}

export function nextId(prefix: string, existing: { id: string }[]): string {
  let i = existing.length + 1;
  const set = new Set(existing.map((x) => x.id));
  while (set.has(prefix + i)) i += 1;
  return prefix + i;
}
