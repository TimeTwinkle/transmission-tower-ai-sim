# -*- coding: utf-8 -*-
"""tools_gen_dataset.py — 生成 data/dataset.csv（一次性构建脚本，非运行时）。

LHS 拉丁超立方 60 组设计变量 × 3 工况，调 core.solve 计算真实响应。
固定种子保证可复现；数据集即"参数—结果对"，网页内嵌同源数据。
MUST NOT 含任何「实测」列（§5.5）；所有数值来自 core。
"""
from __future__ import annotations

import csv
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "core"))

from solve import solve                    # noqa: E402
from schema import LOAD_CASES, DATASET_VERSION, MATERIAL_REFERENCE  # noqa: E402

SEED = 20261119
N = 60
SECTIONS = ["2x2", "3x3", "6x1", "bark_single", "bark_double"]


def lhs(n: int, seed: int) -> list[float]:
    """一维拉丁超立方：n 个 (0,1) 分层样本，打乱。"""
    rnd = random.Random(seed)
    strata = [(i + rnd.random()) / n for i in range(n)]
    rnd.shuffle(strata)
    return strata


def main() -> None:
    rnd = random.Random(SEED)
    taper = [0.125 + v * 0.035 for v in lhs(N, SEED + 1)]       # [0.125,0.160]
    overhang = [120 + v * 160 for v in lhs(N, SEED + 2)]        # [120,280]
    armh = [60 + v * 50 for v in lhs(N, SEED + 3)]              # [60,110]
    screws = [rnd.randint(0, 8) for _ in range(N)]
    sections = [SECTIONS[i % len(SECTIONS)] for i in range(N)]

    header = ["case_id", "section_id", "taper_ratio", "arm_overhang_mm", "arm_height_mm",
              "screw_count", "load_case", "dataset_version",
              "deflection_mm", "member_stress_MPa", "support_reaction_N",
              "lift_off_margin", "top_sway_mm", "min_foot_FZ_N",
              "n_nodes", "n_bars", "mass_g", "model_form_error", "max_error"]
    rows = []
    for i in range(N):
        for lc in LOAD_CASES:
            params = {
                "schema_version": "0.3",
                "case_id": f"LHS{i:03d}",
                "design_variables": {
                    "taper_ratio": round(taper[i], 6),
                    "arm_overhang_mm": round(overhang[i], 3),
                    "arm_height_mm": round(armh[i], 3),
                    "section_id": sections[i],
                    "screw_count": screws[i],
                },
                "material": dict(MATERIAL_REFERENCE, value_kind="reference"),
                "load_case": lc, "hold_seconds": 10, "solver": "simplified",
                "generated_by": "ai", "verified_by": "待人工核实",
            }
            out = solve(params)
            if "error" in out:
                print("skip", params["case_id"], out["details"])
                continue
            rp = out["responses"]
            rows.append({
                "case_id": params["case_id"], "section_id": sections[i],
                "taper_ratio": taper[i], "arm_overhang_mm": overhang[i],
                "arm_height_mm": armh[i], "screw_count": screws[i],
                "load_case": lc, "dataset_version": DATASET_VERSION,
                "deflection_mm": rp["deflection_mm"],
                "member_stress_MPa": rp["member_stress_MPa"],
                "support_reaction_N": json.dumps(rp["support_reaction_N"], ensure_ascii=False),
                "lift_off_margin": rp["lift_off_margin"],
                "top_sway_mm": rp["top_sway_mm"],
                "min_foot_FZ_N": rp["min_foot_FZ_N"],
                "n_nodes": out["meta"]["model"]["n_nodes"],
                "n_bars": out["meta"]["model"]["n_bars"],
                "mass_g": out["meta"]["model"]["mass_g"],
                "model_form_error": max(r["相对误差"] for r in out["meta"]["dimension_compare"]),
                "max_error": out["max_error"],
            })

    out_path = ROOT / "data" / "dataset.csv"
    with out_path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=header)
        w.writeheader()
        w.writerows(rows)
    print(f"wrote {out_path}: {len(rows)} 行 (={N}组 x {len(LOAD_CASES)}工况)")

    # schema 冻结文件（供 REPRODUCE 引用）
    schema_out = ROOT / "data" / "dataset_schema.json"
    schema_out.write_text(json.dumps({
        "dataset_version": DATASET_VERSION, "seed": SEED, "n_samples": N,
        "variable_columns": ["taper_ratio", "arm_overhang_mm", "arm_height_mm",
                             "section_id", "screw_count"],
        "response_columns": ["deflection_mm", "member_stress_MPa", "support_reaction_N",
                             "lift_off_margin", "top_sway_mm", "min_foot_FZ_N"],
        "measured_column": None,
        "measured_note": "实测列不存在：物理实验层未执行（需求书 §1.4）",
        "source": "core.solve 直接刚度法批量计算，非 MIDAS、非实测",
        "header": header,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {schema_out}")


if __name__ == "__main__":
    main()
