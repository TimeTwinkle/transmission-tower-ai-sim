# -*- coding: utf-8 -*-
"""core/stiffness.py — 直接刚度法杆系求解（块 A 简化 / 块 B 有限元两维度）。

维度 A（simplified）：空间桁架，每节点 3 平动自由度，杆只受轴力（铰接）。
维度 B（finite_element）：空间刚架，每节点 6 自由度（含转动），梁含弯曲/扭转刚度。

两维度对同一几何、同三级工况求解；差异 = 模型形式误差（连接刚度/二阶效应），
超差时回查连接刚度，正是需求书 §4.4 / §6.1 的双维度对照机制。

纯函数：吃 model(dict) + 工况 + 材料，吐位移/反力/内力 dict。零 IO / 网络 / DOM。
"""
from __future__ import annotations

import math

import numpy as np

from schema import SECTIONS, LOAD_CASES, G_MS2, ASSUMPTIONS
from geometry import node_xyz


def _section_props(section_id: str, E_MPa: float, nu: float) -> dict:
    s = SECTIONS[section_id]
    A = s["A_mm2"]
    I = s["I_min_mm4"]
    G = E_MPa / (2.0 * (1.0 + nu))
    J = 2.0 * I  # 近似扭转常数（矩形截面简化，建模假定）
    return {"A": A, "I": I, "J": J, "E": E_MPa, "G": G}


def _truss_element(p1, p2, EA: float) -> np.ndarray:
    """空间桁架单元 6x6 刚度（整体坐标）。"""
    d = np.array(p2, dtype=float) - np.array(p1, dtype=float)
    L = np.linalg.norm(d)
    c = d / L
    k = (EA / L) * np.block([[np.outer(c, c), -np.outer(c, c)],
                             [-np.outer(c, c), np.outer(c, c)]])
    return k, L, c


def solve_truss(model: dict, load_case: str, mat: dict) -> dict:
    """维度 A：空间桁架直接刚度法。"""
    nodes = model["nodes"]
    ids = list(nodes.keys())
    idx = {nid: i for i, nid in enumerate(ids)}
    ndof = 3 * len(ids)
    K = np.zeros((ndof, ndof))
    props = _section_props(model["bars"][0]["section_id"],
                           float(mat.get("E_GPa", 6.0)) * 1000.0,
                           ASSUMPTIONS["poisson_ratio"])
    EA = props["E"] * props["A"]

    elem = []
    for b in model["bars"]:
        p1, p2 = node_xyz(model, b["n1"]), node_xyz(model, b["n2"])
        k, L, c = _truss_element(p1, p2, EA)
        dofs = [3 * idx[b["n1"]] + i for i in range(3)] + \
               [3 * idx[b["n2"]] + i for i in range(3)]
        for a in range(6):
            for bb in range(6):
                K[dofs[a], dofs[bb]] += k[a, bb]
        elem.append({"id": b["id"], "group": b["group"], "dofs": dofs,
                     "k": k, "L": L, "c": c, "section_id": b["section_id"]})

    F = np.zeros(ndof)
    lc = LOAD_CASES[load_case]
    g = G_MS2
    for side, sign, key in (("right", 1, "kg_right"), ("left", -1, "kg_left")):
        hid = model["hangs"][side]
        F[3 * idx[hid] + 2] -= lc[key] * g  # -Z 竖向向下

    fixed = set()
    for fid in model["feet"]:
        for i in range(3):
            fixed.add(3 * idx[fid] + i)
    free = [d for d in range(ndof) if d not in fixed]

    Kff = K[np.ix_(free, free)]
    # 轻微正则化防止个别机构奇异（数值稳定，不改变物理结果）
    Kff = Kff + np.eye(len(free)) * (np.trace(Kff) / len(free) * 1e-12)
    u = np.zeros(ndof)
    u[free] = np.linalg.solve(Kff, F[free])
    R = K @ u - F

    # 杆轴力 N = EA/L * c·(u2-u1)；应力 σ=N/A
    member_forces = []
    for e in elem:
        u1 = u[e["dofs"][0:3]]
        u2 = u[e["dofs"][3:6]]
        N = (EA / e["L"]) * float(np.dot(e["c"], u2 - u1))
        stress = N / props["A"]
        member_forces.append({"id": e["id"], "group": e["group"], "N_N": round(N, 4),
                              "stress_MPa": round(stress, 4), "L_mm": round(e["L"], 3)})

    return _assemble_response(model, ids, idx, u, R, member_forces, "space_truss", mat)


def _frame_element(p1, p2, props: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """空间梁单元：返回 (整体刚度 12x12, 局部刚度 12x12, 转换矩阵 12x12, L)。"""
    p1 = np.array(p1, dtype=float); p2 = np.array(p2, dtype=float)
    d = p2 - p1
    L = np.linalg.norm(d)
    ex = d / L
    # 构造局部坐标系（ex 沿杆轴，ey/ez 正交）
    ref = np.array([0.0, 0.0, 1.0])
    if abs(np.dot(ex, ref)) > 0.999:
        ref = np.array([0.0, 1.0, 0.0])
    ey = np.cross(ref, ex); ey /= np.linalg.norm(ey)
    ez = np.cross(ex, ey)
    R = np.vstack([ex, ey, ez])  # 3x3，行=局部轴在整体坐标的方向余弦

    E, G, A, I, J = props["E"], props["G"], props["A"], props["I"], props["J"]
    k = np.zeros((12, 12))
    # 轴向
    k[0, 0] = k[6, 6] = E * A / L; k[0, 6] = k[6, 0] = -E * A / L
    # 扭转
    k[3, 3] = k[9, 9] = G * J / L; k[3, 9] = k[9, 3] = -G * J / L
    # 绕局部 z 轴弯曲（uy, rot_z），用 I
    a = 12 * E * I / L**3; b = 6 * E * I / L**2; c = 4 * E * I / L; dd = 2 * E * I / L
    for i, j, sgn in ((1, 7, 1),):
        k[i, i] += a; k[j, j] += a; k[i, j] += -a; k[j, i] += -a
        k[i, 5] += b; k[5, i] += b; k[j, 5] += -b; k[5, j] += -b
        k[i, 11] += b; k[11, i] += b; k[j, 11] += -b; k[11, j] += -b
        k[5, 5] += c; k[11, 11] += c; k[5, 11] += dd; k[11, 5] += dd
    # 绕局部 y 轴弯曲（uz, rot_y），用 I
    k[2, 2] += a; k[8, 8] += a; k[2, 8] += -a; k[8, 2] += -a
    k[2, 4] += -b; k[4, 2] += -b; k[8, 4] += b; k[4, 8] += b
    k[2, 10] += -b; k[10, 2] += -b; k[8, 10] += b; k[10, 8] += b
    k[4, 4] += c; k[10, 10] += c; k[4, 10] += dd; k[10, 4] += dd

    T = np.zeros((12, 12))
    for blk in range(4):
        T[3*blk:3*blk+3, 3*blk:3*blk+3] = R
    kg = T.T @ k @ T
    return kg, k, T, L


def solve_frame(model: dict, load_case: str, mat: dict) -> dict:
    """维度 B：空间刚架直接刚度法（梁单元，含弯曲/扭转刚度）。"""
    nodes = model["nodes"]
    ids = list(nodes.keys())
    idx = {nid: i for i, nid in enumerate(ids)}
    ndof = 6 * len(ids)
    K = np.zeros((ndof, ndof))
    props = _section_props(model["bars"][0]["section_id"],
                           float(mat.get("E_GPa", 6.0)) * 1000.0,
                           ASSUMPTIONS["poisson_ratio"])
    elem = []
    for b in model["bars"]:
        kg, _, _, L = _frame_element(node_xyz(model, b["n1"]), node_xyz(model, b["n2"]), props)
        dofs = [6 * idx[b["n1"]] + i for i in range(6)] + \
               [6 * idx[b["n2"]] + i for i in range(6)]
        for a in range(12):
            for bb in range(12):
                K[dofs[a], dofs[bb]] += kg[a, bb]
        elem.append({"id": b["id"], "group": b["group"], "dofs": dofs, "L": L})

    F = np.zeros(ndof)
    lc = LOAD_CASES[load_case]; g = G_MS2
    for side, key in (("right", "kg_right"), ("left", "kg_left")):
        F[6 * idx[model["hangs"][side]] + 2] -= lc[key] * g

    fixed = set()
    for fid in model["feet"]:
        for i in range(6):
            fixed.add(6 * idx[fid] + i)  # 柱脚固结
    free = [d for d in range(ndof) if d not in fixed]
    Kff = K[np.ix_(free, free)]
    Kff = Kff + np.eye(len(free)) * (np.trace(Kff) / len(free) * 1e-12)
    u = np.zeros(ndof)
    u[free] = np.linalg.solve(Kff, F[free])
    R = K @ u - F

    # 梁端力：f_local = k_local·T·u_e，取轴力；等效应力 = |N|/A + |M|max·c/I
    member_forces = []
    c_half = SECTIONS[model["bars"][0]["section_id"]]["b_mm"] / 2.0
    for b, e in zip(model["bars"], elem):
        _, kloc, T, L = _frame_element(node_xyz(model, b["n1"]), node_xyz(model, b["n2"]), props)
        ue = u[e["dofs"]]
        fl = kloc @ (T @ ue)  # 梁端局部力 [N,Vy,Vz,Tx,My,Mz, ...]
        N = fl[0]
        Mmax = max(abs(fl[4]), abs(fl[5]), abs(fl[10]), abs(fl[11]))
        stress = abs(N) / props["A"] + Mmax * c_half / props["I"]
        member_forces.append({"id": e["id"], "group": e["group"],
                              "N_N": round(float(N), 4), "stress_MPa": round(float(stress), 4),
                              "L_mm": round(L, 3)})
    return _assemble_response(model, ids, idx, u, R, member_forces, "space_frame", mat)


def _assemble_response(model, ids, idx, u, R, member_forces, model_kind, mat) -> dict:
    """把位移/反力/内力整理为统一响应结构。"""
    dof_per = 6 if model_kind == "space_frame" else 3
    # 挂点竖向位移（关注量）
    hang_disp = {}
    for side, hid in model["hangs"].items():
        hang_disp[side] = round(float(u[dof_per * idx[hid] + 2]), 5)
    # 塔顶水平位移（侧向变形）
    top = [nid for nid, v in model["nodes"].items() if abs(v["z"] - 600.0) < 1e-6]
    top_sway = max((math.hypot(float(u[dof_per * idx[t]]), float(u[dof_per * idx[t] + 1]))
                    for t in top), default=0.0)

    # 柱脚反力（Z 分量；拉力为负 → 脱开预警）
    reactions = {}
    for fid in model["feet"]:
        reactions[fid] = {
            "FX": round(float(R[dof_per * idx[fid] + 0]), 4),
            "FY": round(float(R[dof_per * idx[fid] + 1]), 4),
            "FZ": round(float(R[dof_per * idx[fid] + 2]), 4),
        }
    min_fz = min(v["FZ"] for v in reactions.values())
    max_fz = max(v["FZ"] for v in reactions.values())
    max_abs_stress = max((abs(m["stress_MPa"]) for m in member_forces), default=0.0)
    max_comp_N = min((m["N_N"] for m in member_forces), default=0.0)  # 负=压

    return {
        "model_kind": model_kind,
        "max_abs_stress_MPa": round(max_abs_stress, 4),
        "max_compression_N": round(max_comp_N, 4),
        "min_foot_FZ_N": round(min_fz, 4),
        "max_foot_FZ_N": round(max_fz, 4),
        "hang_deflection_mm": hang_disp,
        "max_hang_deflection_mm": round(max(abs(v) for v in hang_disp.values()), 5),
        "top_sway_mm": round(top_sway, 5),
        "reactions": reactions,
        "member_forces": member_forces,
        "u": u,  # 原始位移向量（仅供内部着色/变形虚线，不写入对外 JSON）
    }
