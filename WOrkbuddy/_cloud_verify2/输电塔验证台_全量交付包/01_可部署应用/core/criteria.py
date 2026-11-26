# -*- coding: utf-8 -*-
"""core/criteria.py — 六条失效判据（块 D）。

每条对任一方案输出 pass(过/不过) + margin(裕度) + threshold_source(阈值来源)。
破坏性分析定义 = 建立判据库逐工况算到极限，输出破坏模式与顺序（markdown_2 块D），
不是猜哪里会坏。阈值来源逐条可追溯；知识库未给的阈值标注建模假定。

纯函数，零 IO/网络/DOM。
"""
from __future__ import annotations

import math

from schema import (CRITERIA_DEFS, ASSUMPTIONS, SECTIONS, FIXED_ENVELOPE,
                    MATERIAL_REFERENCE)


def _margin(pass_: bool, ratio: float) -> float:
    """裕度定义：ratio=需求/能力；pass=ratio<=1。margin=1-ratio（>0 安全裕度）。"""
    return round(1.0 - ratio, 4)


def evaluate_criteria(model: dict, resp: dict, params: dict, mat: dict) -> list[dict]:
    """按 C-1..C-6 顺序返回六条判据结果。"""
    section = model["bars"][0]["section_id"]
    sec = SECTIONS[section]
    m = model["metrics"]
    tensile = float(mat.get("tensile_MPa", MATERIAL_REFERENCE["tensile_MPa"]))
    compressive = float(mat.get("compressive_MPa", MATERIAL_REFERENCE["compressive_MPa"]))
    E = float(mat.get("E_GPa", MATERIAL_REFERENCE["E_GPa"])) * 1000.0
    screws = int(params["design_variables"]["screw_count"])

    # C-1 柱脚脱开：最大上拔力 > 螺钉抗拔能力(screws×单颗抗拔力)
    pullout_cap = screws * ASSUMPTIONS["screw_pullout_N"]
    uplift = max(0.0, -resp["min_foot_FZ_N"])
    c1_ratio = (uplift / pullout_cap) if pullout_cap > 0 else (1.0 if uplift > 0 else 0.0)

    # C-2 强度超限：max|σ| 与 拉/压强度比较，取更不利的比值
    sig = resp["max_abs_stress_MPa"]
    c2_ratio = max(sig / tensile if tensile > 0 else 9.9,
                   sig / compressive if compressive > 0 else 9.9)

    # C-3 压杆失稳：长细比 + 欧拉临界。用最长压杆 L/i，欧拉 σcr=π²E/λ²
    lam = max((b["L_mm"] / math.sqrt(sec["I_min_mm4"] / sec["A_mm2"])
               for b in model["bars"]), default=0.0)
    sigma_cr = math.pi**2 * E / (lam**2) if lam > 0 else 0.0
    comp_stress = abs(resp["max_compression_N"]) / sec["A_mm2"]
    c3_ratio = max(lam / ASSUMPTIONS["slenderness_max"],
                   comp_stress / sigma_cr if sigma_cr > 0 else 9.9)

    # C-4 整体倾覆：抗倾覆安全系数 = 稳定力矩/倾覆力矩（用柱脚压力vs上拔近似）
    # 稳定侧 = 最大压力合力；倾覆侧 = 上拔合力；FS = max(FZ)/max(0,-min FZ)
    down = max(resp["max_foot_FZ_N"], 0.0)
    up = uplift
    fs = down / up if up > 1e-9 else 99.0
    c4_ratio = ASSUMPTIONS["overturn_FS_min"] / fs

    # C-5 横担挠度：max 挂点下挠 vs 允许值 H/250（word_15 位移比口径）
    defl = resp["max_hang_deflection_mm"]
    allow = FIXED_ENVELOPE["tower_height_mm"] / 250.0
    c5_ratio = defl / allow if allow > 0 else 9.9

    # C-6 胶接不足：挂点反力（最大杆轴力代理）vs 胶接能力 2MPa×400mm²
    glue_cap = ASSUMPTIONS["glue_shear_MPa"] * ASSUMPTIONS["glue_area_mm2"]
    demand = max((abs(bf["N_N"]) for bf in resp["member_forces"]), default=0.0)
    c6_ratio = demand / glue_cap if glue_cap > 0 else 9.9

    ratios = [c1_ratio, c2_ratio, c3_ratio, c4_ratio, c5_ratio, c6_ratio]
    out = []
    for (d, r) in zip(CRITERIA_DEFS, ratios):
        pass_ = bool(r <= 1.0)
        out.append({"id": d["id"], "name": d["name"], "pass": pass_,
                    "margin": _margin(pass_, r), "ratio": round(r, 4),
                    "threshold_source": d["threshold_source"]})
    return out


def failure_sequence(criteria: list[dict]) -> list[str]:
    """破坏模式与顺序：按裕度从小到大（最先触发的在前）。"""
    return [c["id"] for c in sorted(criteria, key=lambda c: c["margin"])]
