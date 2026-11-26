# -*- coding: utf-8 -*-
"""core/schema.py — 冻结的输入/输出 JSON schema、枚举与阈值来源。

规范性字段依据需求书 v0.3 §5.2 / §5.3 / §5.5。
每一处数值都标注来源；凡知识库未给出的阈值一律标注「建模假定（待标定）」，
不得冒充 media_id 事实。本模块为纯常量 + 纯函数，零 IO / 零网络 / 零 DOM。
"""
from __future__ import annotations

SCHEMA_VERSION = "0.3"
DATASET_VERSION = "0.3.0-LHS60"

# ---------- 固定包络（只读，越界即拒绝）依据 word_19 / 需求书 §5.2 ----------
FIXED_ENVELOPE = {
    "tower_height_mm": 600,
    "base_mm": [200, 200],
    "top_mm": [50, 50],
    "arm_total_mm": 500,
    "arm_bottom_mm": 400,
    "arm_high_mm": 85,
    "base_plate_mm": [300, 300],
    "hang_distance_mm": 500,
    "hang_tol_mm": 10,
    "screw_d_mm": 4,
    "screw_max": 8,
}

# ---------- 材料参考值：word_19 / markdown_2 块A ----------
# reference 不可直接当设计值（word_4）；须抽样标定后按 value_kind=calibrated 传标准值。
MATERIAL_REFERENCE = {
    "density_g_cm3": 0.8,
    "tensile_MPa": 60.0,
    "compressive_MPa": 30.0,
    "E_GPa": 6.0,
}

# ---------- 截面库 ----------
# 截面积按赛题材料规格的 mm 尺寸计算（word_19）；竹皮折算宽度为建模假定（待标定）。
# I_min = 最小惯性矩（用于欧拉失稳）；i = sqrt(I_min / A)。
SECTIONS = {
    "2x2":         {"b_mm": 2.0,  "h_mm": 2.0,  "A_mm2": 4.0, "I_min_mm4": 1.333333, "source": "word_19 竹杆 930×2×2.0"},
    "3x3":         {"b_mm": 3.0,  "h_mm": 3.0,  "A_mm2": 9.0, "I_min_mm4": 6.750000, "source": "word_19 竹杆 930×3×3.0"},
    "6x1":         {"b_mm": 6.0,  "h_mm": 1.0,  "A_mm2": 6.0, "I_min_mm4": 0.500000, "source": "word_19 竹杆 930×6×1.0"},
    "bark_single": {"b_mm": 20.0, "h_mm": 0.2,  "A_mm2": 4.0, "I_min_mm4": 0.013333, "source": "word_19 竹皮 0.20mm 单层；折算宽度 20mm 为建模假定（待标定）"},
    "bark_double": {"b_mm": 20.0, "h_mm": 0.35, "A_mm2": 7.0, "I_min_mm4": 0.071458, "source": "word_19 竹皮 0.35mm 双层；折算宽度 20mm 为建模假定（待标定）"},
}

# ---------- 三级工况（word_19 / markdown_6 P4）----------
G_MS2 = 9.80665
LOAD_CASES = {
    "level1_4kg_sym":  {"kg_left": 2.0, "kg_right": 2.0, "hold_s": 10, "label": "一级 4kg 对称"},
    "level2_6kg_asym": {"kg_left": 4.0, "kg_right": 2.0, "hold_s": 10, "label": "二级 6kg 不对称"},
    "level3_12kg_sym": {"kg_left": 6.0, "kg_right": 6.0, "hold_s": 10, "label": "三级 12kg 对称"},
}

# ---------- 判据阈值来源（每一条都可点开看到「谁定的」）----------
# 凡未见于知识库的数值一律「建模假定（待标定）」，绝不写成既有事实。
CRITERIA_DEFS = [
    {"id": "C-1", "name": "柱脚脱开",
     "threshold_source": "螺钉 ≤8 颗、每颗计 1g、直径 4mm 依据 word_19；单颗抗拔力 100N 为建模假定（待抽样标定）"},
    {"id": "C-2", "name": "强度超限",
     "threshold_source": "顺纹抗拉 60MPa / 抗压 30MPa 为 word_19 材料参考值；reference 不得直接当设计值（word_4）"},
    {"id": "C-3", "name": "压杆失稳",
     "threshold_source": "长细比限值 150 为建模假定（参照木结构常用值，待标定）；判据必须存在依据 markdown_2 块D"},
    {"id": "C-4", "name": "整体倾覆",
     "threshold_source": "抗倾覆安全系数阈值 1.5 为建模假定（待标定）；二级不对称倾覆机制依据 markdown_10"},
    {"id": "C-5", "name": "横担挠度",
     "threshold_source": "位移比 1/250 口径依据 word_15（负面样本中出现的验算比），限值 = H/250"},
    {"id": "C-6", "name": "胶接不足",
     "threshold_source": "胶接抗剪强度 2MPa、节点胶接面积 400mm² 为建模假定（待标定）；判据存在依据 markdown_2 块D"},
]

# ---------- 建模假定（集中声明，供网页「模型适用边界」与局限引用）----------
ASSUMPTIONS = {
    "poisson_ratio": 0.30,
    "screw_pullout_N": 100.0,
    "glue_shear_MPa": 2.0,
    "glue_area_mm2": 400.0,
    "overturn_FS_min": 1.5,
    "slenderness_max": 150.0,
    "bark_band_width_mm": 20.0,
    "note": "以上为建模假定，均待材料/节点参数试验标定（本版未执行，见需求书 §6.7）",
}

INPUT_FIELDS = {
    "schema_version": "string", "case_id": "string",
    "design_variables": ["taper_ratio", "arm_overhang_mm", "arm_height_mm", "section_id", "screw_count"],
    "fixed_envelope": "只读", "material": ["density_g_cm3", "tensile_MPa", "compressive_MPa", "E_GPa", "value_kind"],
    "load_case": "enum[level1_4kg_sym,level2_6kg_asym,level3_12kg_sym]",
    "hold_seconds": 10, "solver": "enum[simplified,surrogate,midas]",
}

OUTPUT_FIELDS = {
    "schema_version": "string", "case_id": "string",
    "responses": ["deflection_mm", "member_stress_MPa", "support_reaction_N", "lift_off_margin"],
    "criteria": "[id,name,pass,margin,threshold_source] x6",
    "error_budget": ["model_form", "calibration", "discretization"],
    "max_error": "number",
    "meta": ["solver", "dataset_version", "generated_by", "verified_by", "model", "assumptions"],
}

# ---------- 纯函数校验 ----------

def validate_input(p: dict) -> list[str]:
    """返回错误字符串列表；空列表表示合法。纯函数。"""
    errs: list[str] = []
    if not isinstance(p, dict):
        return ["输入必须是 dict"]
    if p.get("schema_version") != SCHEMA_VERSION:
        errs.append(f"schema_version 必须为 {SCHEMA_VERSION}")
    dv = p.get("design_variables", {})
    if not isinstance(dv, dict):
        return errs + ["design_variables 必须是 dict"]
    # 塔顶半宽 a(H)=100-taper*600 须 ≤25（顶面不大于50的赛题包络，ward_19），
    # 故 taper≥0.125；taper<1/6 保证半宽>0。标准收分 0.125 恰取到顶50。
    # 裁定说明见 DELIVERY.md：底锁200，收分向"更尖更轻"方向可调，不做出超包络的塔。
    t = dv.get("taper_ratio")
    if not isinstance(t, (int, float)) or not (0.125 <= t <= 0.16):
        errs.append("taper_ratio 必须 ∈ [0.125, 0.160]（0.125=赛题标准收分顶50；更大=塔顶<50，仍不超包络）")
    oh = dv.get("arm_overhang_mm")
    if not isinstance(oh, (int, float)) or not (120.0 <= oh <= 280.0):
        errs.append("arm_overhang_mm 必须 ∈ [120, 280]")
    ah = dv.get("arm_height_mm")
    if not isinstance(ah, (int, float)) or not (60.0 <= ah <= 110.0):
        errs.append("arm_height_mm 必须 ∈ [60, 110]")
    if dv.get("section_id") not in SECTIONS:
        errs.append(f"section_id 必须为 {list(SECTIONS)} 之一")
    sc = dv.get("screw_count")
    if not isinstance(sc, int) or not (0 <= sc <= FIXED_ENVELOPE["screw_max"]):
        errs.append("screw_count 必须为 0..8 的整数（word_19）")
    # 固定包络只读且不得越界
    fe = p.get("fixed_envelope", {})
    for k, v in FIXED_ENVELOPE.items():
        if k in fe and fe[k] != v:
            errs.append(f"fixed_envelope.{k} 为只读常量，须等于 {v}")
    mat = p.get("material", {})
    if mat.get("value_kind") not in ("reference", "calibrated"):
        errs.append("material.value_kind 必须为 reference 或 calibrated（word_4）")
    if p.get("load_case") not in LOAD_CASES:
        errs.append(f"load_case 必须为 {list(LOAD_CASES)} 之一")
    if p.get("solver") not in ("simplified", "surrogate", "midas"):
        errs.append("solver 必须为 simplified / surrogate / midas 之一")
    return errs


def validate_output(r: dict) -> list[str]:
    errs: list[str] = []
    if not isinstance(r, dict):
        return ["输出必须是 dict"]
    for k in ("responses", "criteria", "error_budget", "meta", "max_error"):
        if k not in r:
            errs.append(f"输出缺字段 {k}")
    if isinstance(r.get("criteria"), list) and len(r["criteria"]) != 6:
        errs.append("criteria 必须恰为 6 条")
    return errs
