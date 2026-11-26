# -*- coding: utf-8 -*-
"""adapters/surrogate.py — SurrogateAdapter（数据集/查表插值，网页实时）。

数据集 = core 批量算出的参数—结果对（csv）。代理模型用反距离加权插值（IDW），
属 §5.6 的 B2 降级「查表 + 多维插值」，网页照样实时，不声称浏览器跑 MIDAS。

纯函数：给设计变量+工况，插值出响应；零 IO（数据集由调用方注入）。
"""
from __future__ import annotations

import math

try:
    from .base import SolverAdapter  # 包导入
except ImportError:
    from base import SolverAdapter  # 脚本直跑

VARS = ["taper_ratio", "arm_overhang_mm", "arm_height_mm", "screw_count"]
# 各变量尺度（用于归一化距离）
SCALE = {"taper_ratio": 0.01, "arm_overhang_mm": 20.0,
         "arm_height_mm": 10.0, "screw_count": 1.0}


class SurrogateAdapter(SolverAdapter):
    name = "surrogate"

    def __init__(self, rows: list[dict], section_id: str, power: int = 2):
        # 只保留同截面的样本
        self.rows = [r for r in rows if r.get("section_id") == section_id] or rows
        self.power = power

    def solve(self, model_data: dict) -> dict:
        dv = {**model_data["design_variables"]}
        lc = model_data["load_case"]
        section = dv.get("section_id", "3x3")
        x = [dv.get(v, 0.0) for v in VARS]

        cand = []
        for r in self.rows:
            if r.get("load_case") != lc:
                continue
            if r.get("section_id") != section:
                continue
            d2 = sum(((x[i] - float(r[v])) / SCALE[v]) ** 2 for i, v in enumerate(VARS))
            cand.append((d2, r))
        cand.sort(key=lambda t: t[0])
        if not cand:
            return {"error": "数据集无匹配样本", "load_case": lc, "section_id": section}

        # 命中样本点（距离≈0）直接返回，保证与内核逐位一致
        if cand[0][0] < 1e-9:
            return self._to_result(cand[0][1])

        k = min(8, len(cand))
        near = cand[:k]
        weights = []
        for d2, _ in near:
            w = 1.0 / (d2 ** (self.power / 2.0)) if d2 > 1e-12 else 1e12
            weights.append(w)
        tot = sum(weights)
        weights = [w / tot for w in weights]

        fields = ["deflection_mm", "member_stress_MPa", "lift_off_margin",
                  "top_sway_mm", "min_foot_FZ_N", "n_nodes", "n_bars", "mass_g"]
        blended = {f: sum(w * float(r[f]) for w, (_, r) in zip(weights, near)) for f in fields}
        blended["support_reaction_N"] = near[0][1]["support_reaction_N"]
        blended["section_id"] = section
        blended["load_case"] = lc
        blended["interpolated"] = True
        blended["nearest_distance"] = round(math.sqrt(near[0][0]), 4)
        return self._to_result(blended)

    @staticmethod
    def _to_result(row: dict) -> dict:
        return {
            "responses": {
                "deflection_mm": round(float(row["deflection_mm"]), 5),
                "member_stress_MPa": round(float(row["member_stress_MPa"]), 5),
                "support_reaction_N": row["support_reaction_N"],
                "lift_off_margin": round(float(row["lift_off_margin"]), 5),
                "top_sway_mm": round(float(row.get("top_sway_mm", 0.0)), 5),
                "min_foot_FZ_N": round(float(row["min_foot_FZ_N"]), 5),
            },
            "meta": {
                "model": {"n_nodes": row.get("n_nodes"), "n_bars": row.get("n_bars"),
                          "mass_g": row.get("mass_g")},
                "interpolated": row.get("interpolated", False),
            },
        }
