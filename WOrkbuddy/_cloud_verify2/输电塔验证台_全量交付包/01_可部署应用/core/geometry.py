# -*- coding: utf-8 -*-
"""core/geometry.py — 参数化杆系建模（块 A/B 共用几何）。

依据需求书 v0.3 §4.3：任意高度 z 处半宽 a(z)=100−0.125 z（标准收分），
四角点 (±a(z), ±a(z), z)。本模块用 taper_ratio 参数化收分（标准 0.125），
底 200 固定，塔顶随收分变化但不超包络。

形式口径按 2026-11-13 决策记录（markdown_17 / note_45）：
横担四棱锥（挂点为锥顶、塔身 z=arm_bottom 四角为锥底）、柱身四棱台。
v1.0 的「96 杆/36 节点/139g」为待复核量化结果，本模块输出真实生成数量。

纯函数：输入设计变量+包络+材料，输出节点/单元字典。零 IO / 零 DOM。
"""
from __future__ import annotations

import math

from schema import FIXED_ENVELOPE, SECTIONS


def half_width(z: float, taper: float) -> float:
    """a(z) = 100 − taper·z（taper=0.125 即需求书 §4.3 原式）。"""
    return FIXED_ENVELOPE["base_mm"][0] / 2.0 - taper * z


def build_model(dv: dict, fe: dict | None = None, mat: dict | None = None) -> dict:
    """由设计变量生成输电塔空间杆系。dv 需含 schema 的 5 个设计变量。

    返回：
      nodes  : {id: {'x','y','z'}}
      bars   : [{id,n1,n2,group,L_mm,section_id}]
      hangs  : {'left':id,'right':id}  挂点（锥顶），落在节点上
      feet   : [id x4]                 柱脚节点（固结）
      arms   : {side:{'root':[4 ids],'hang':id,'lower':[2 ids]}}
      metrics: 杆数/节点数/总长/估重/挂点中心距/包络判定
    """
    taper = float(dv["taper_ratio"])
    overhang = float(dv["arm_overhang_mm"])
    arm_h = float(dv["arm_height_mm"])
    section = dv["section_id"]
    screws = int(dv["screw_count"])
    mat = mat or {}
    density = float(mat.get("density_g_cm3", 0.8))  # g/cm³

    H = FIXED_ENVELOPE["tower_height_mm"]           # 600
    arm_z = FIXED_ENVELOPE["arm_bottom_mm"]         # 400
    z_layers = [0.0, 200.0, arm_z, float(H)]        # 需求书 §4.3 锚点层
    corner_xy = [(1, 1), (1, -1), (-1, -1), (-1, 1)]

    nodes: dict[str, dict] = {}
    bars: list[dict] = []
    bar_seq = 0

    def add_bar(n1: str, n2: str, group: str) -> None:
        nonlocal bar_seq
        p, q = nodes[n1], nodes[n2]
        L = math.dist((p["x"], p["y"], p["z"]), (q["x"], q["y"], q["z"]))
        bars.append({"id": f"b{bar_seq:03d}", "n1": n1, "n2": n2,
                     "group": group, "L_mm": round(L, 4), "section_id": section})
        bar_seq += 1

    # --- 柱身四棱台：4 层 × 4 角 ---
    for zi, z in enumerate(z_layers):
        a = half_width(z, taper)
        for ci, (sx, sy) in enumerate(corner_xy):
            nodes[f"n{zi}_{ci}"] = {"x": round(sx * a, 4),
                                    "y": round(sy * a, 4), "z": round(z, 4)}
    feet = [f"n0_{ci}" for ci in range(4)]

    # 竖杆（角柱）：相邻层同角
    for zi in range(len(z_layers) - 1):
        for ci in range(4):
            add_bar(f"n{zi}_{ci}", f"n{zi+1}_{ci}", "column")

    # 水平环杆（每层四边）
    for zi in range(len(z_layers)):
        for ci in range(4):
            add_bar(f"n{zi}_{ci}", f"n{zi}_{(ci+1)%4}", "ring")

    # 斜撑：第一段 z0~200 用交叉 X（柱脚自平衡构造，markdown_10），其余段单斜
    for zi in range(len(z_layers) - 1):
        for ci in range(4):
            nj = (ci + 1) % 4
            add_bar(f"n{zi}_{ci}", f"n{zi+1}_{nj}", "brace")
            if zi == 0:
                add_bar(f"n{zi}_{nj}", f"n{zi+1}_{ci}", "brace_x")  # 交叉自平衡

    # --- 横担四棱锥：z=arm_z 层四角为锥底，挂点为锥顶 ---
    hang_x = half_width(arm_z, taper) + overhang
    zi_arm = z_layers.index(arm_z)
    root_ids = [f"n{zi_arm}_{ci}" for ci in range(4)]
    hangs: dict[str, str] = {}
    arms: dict = {}
    for side, sign in (("right", 1), ("left", -1)):
        hid = f"hang_{side}"
        nodes[hid] = {"x": round(sign * hang_x, 4), "y": 0.0, "z": round(arm_z, 4)}
        hangs[side] = hid
        # 四棱锥 4 条棱（根部 4 角 → 挂点锥顶）；挂点处 4 杆交汇 = 端部加强
        for rid in root_ids:
            add_bar(rid, hid, "arm_cone")
        # 下斜拉：挂点 → z=200 层同侧 2 角，抑制横担下挠（三角锥加强）
        lower_ids = [f"n{z_layers.index(200.0)}_{ci}" for ci in (0, 1)] if sign > 0 \
            else [f"n{z_layers.index(200.0)}_{ci}" for ci in (2, 3)]
        for lid in lower_ids:
            add_bar(lid, hid, "arm_tie")
        arms[side] = {"root": root_ids, "hang": hid, "lower": lower_ids}

    # --- 度量（真实生成值，不编造 96/36/139） ---
    total_len = sum(b["L_mm"] for b in bars)
    A = SECTIONS[section]["A_mm2"]
    volume_mm3 = total_len * A
    mass_g = volume_mm3 / 1000.0 * density + screws * 1.0  # mm³→cm³；每颗螺钉 +1g
    center_dist = round(2 * hang_x, 3)
    envelope_ok = abs(center_dist - FIXED_ENVELOPE["hang_distance_mm"]) \
        <= FIXED_ENVELOPE["hang_tol_mm"]
    top_half = half_width(H, taper)
    envelope_top_ok = top_half <= FIXED_ENVELOPE["top_mm"][0] / 2.0 + 1e-6

    metrics = {
        "n_nodes": len(nodes), "n_bars": len(bars),
        "total_length_mm": round(total_len, 2),
        "mass_g": round(mass_g, 3),
        "hang_center_distance_mm": center_dist,
        "envelope_hang_ok": envelope_ok,
        "envelope_top_ok": envelope_top_ok,
        "top_half_mm": round(top_half, 3),
        "section_area_mm2": A,
        "form_note": "横担四棱锥/柱身四棱台口径（markdown_17）；v1.0 96杆/36节点/139g 待按新形式复核",
    }
    return {"nodes": nodes, "bars": bars, "hangs": hangs, "feet": feet,
            "arms": arms, "metrics": metrics}


def node_xyz(model: dict, nid: str) -> tuple[float, float, float]:
    n = model["nodes"][nid]
    return (n["x"], n["y"], n["z"])
