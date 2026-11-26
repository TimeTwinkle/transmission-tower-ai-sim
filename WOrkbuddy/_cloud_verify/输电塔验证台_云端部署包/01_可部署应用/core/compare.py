# -*- coding: utf-8 -*-
"""core/compare.py — 双维度对照 + 误差分类（块 C，v0.3 降级为双维度）。

块 A（空间桁架简化）↔ 块 B（空间刚架有限元）。物理实验层不存在（§1.4），
「实测」列恒留空并注明未执行，MUST NOT 生成/推算任何实测值。

误差三类分列（word_4）：模型形式误差 / 标定误差 / 离散化误差；max_error 单独列。
阈值：熟悉工况 <5%，未测试中等变化 <10%；超差回查连接刚度/二阶效应/剪切变形。

纯函数。
"""
from __future__ import annotations

from schema import ASSUMPTIONS


# 偏差表表头（word_4 附二原文，实测列保留但留空）
DEVIATION_HEADER = ["部位", "量", "简化模型", "有限元", "实测",
                    "相对误差", "误差分类（形式/标定/离散）", "误差定位结论", "是否过阈（5%/10%）"]
NOT_MEASURED = "物理实验层未执行"


def compare_dimensions(resp_a: dict, resp_b: dict) -> dict:
    """块A↔块B 三工况逐项对照（此处为单工况调用，由 solve 汇总三工况）。"""
    rows = []
    items = [
        ("挂点挠度", "deflection_mm",
         resp_a["max_hang_deflection_mm"], resp_b["max_hang_deflection_mm"]),
        ("杆件应力", "member_stress_MPa",
         resp_a["max_abs_stress_MPa"], resp_b["max_abs_stress_MPa"]),
        ("柱脚反力", "support_reaction_N",
         abs(resp_a["min_foot_FZ_N"]), abs(resp_b["min_foot_FZ_N"])),
        ("塔顶侧移", "top_sway_mm", resp_a["top_sway_mm"], resp_b["top_sway_mm"]),
    ]
    for part, qty, va, vb in items:
        rel = abs(va - vb) / abs(vb) if abs(vb) > 1e-9 else (0.0 if abs(va) < 1e-9 else 9.9)
        rows.append({
            "部位": part, "量": qty,
            "简化模型": round(va, 5), "有限元": round(vb, 5),
            "实测": "",  # 留空，不填估算/模拟值
            "相对误差": round(rel, 5),
            "误差分类（形式/标定/离散）": "模型形式（连接刚度/弯曲自由度）",
            "误差定位结论": _locate(part, rel),
            "是否过阈（5%/10%）": "过阈" if rel > 0.10 else ("边缘" if rel > 0.05 else "通过"),
        })
    return {"rows": rows, "max_rel_error": max((r["相对误差"] for r in rows), default=0.0)}


def _locate(part: str, rel: float) -> str:
    if rel <= 0.05:
        return "两维度一致，误差在熟悉工况 5% 内"
    if part == "挂点挠度":
        return "简化桁架忽略横担弯曲与连接刚度，挠度偏小；回查连接刚度与二阶效应"
    if part == "杆件应力":
        return "刚架含弯曲应力，简化桁架仅轴力；差异集中在横担根部受弯节点"
    if part == "柱脚反力":
        return "上拔力差异源于刚架柱脚固结弯矩重分布"
    return "侧移差异源于剪切变形与连接刚度未计入简化模型"


def error_budget(rel_model_form: float, value_kind: str) -> dict:
    """三类误差分列：形式/标定/离散。标定误差依 value_kind 决定。"""
    # 标定误差：reference 未标定 → 标注为未量化（不给假数）；calibrated → 用假定 CV 5%
    calibration = "未量化（material.value_kind=reference，材料未抽样标定）" \
        if value_kind == "reference" else 0.05
    discretization = "未量化（本版未做网格加密对照）"
    budget = {"model_form": round(rel_model_form, 5),
              "calibration": calibration, "discretization": discretization}
    numeric = [v for v in (budget["model_form"],
                           calibration if isinstance(calibration, (int, float)) else 0.0,
                           0.0) if isinstance(v, (int, float))]
    return {"error_budget": budget, "max_error": round(max(numeric), 5)}


def per_case_deviation(comp: dict, load_case: str, case_id: str) -> list[dict]:
    """给每行补 case_id / 工况，形成总偏差表行。"""
    out = []
    for r in comp["rows"]:
        rr = dict(r)
        rr["case_id"] = case_id
        rr["工况"] = load_case
        out.append(rr)
    return out
