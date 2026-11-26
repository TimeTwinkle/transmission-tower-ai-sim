# -*- coding: utf-8 -*-
"""core/solve.py — 纯计算内核入口：参数 JSON → 结果 JSON。

纯函数 solve(params) 零 IO；CLI(main) 只做读文件/写文件，计算全在纯函数内。
Node 薄层以子进程调用本 CLI，保证三壳共用同一内核。

用法：
  python core/solve.py --input data/cases/demo.json --out result.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from schema import (SCHEMA_VERSION, DATASET_VERSION, FIXED_ENVELOPE, MATERIAL_REFERENCE,
                    LOAD_CASES, ASSUMPTIONS, validate_input, validate_output)
from geometry import build_model
from stiffness import solve_truss, solve_frame
from criteria import evaluate_criteria, failure_sequence
from compare import compare_dimensions, error_budget, per_case_deviation, DEVIATION_HEADER, NOT_MEASURED


def solve(params: dict) -> dict:
    """纯函数：core 输入 JSON → core 输出 JSON（§5.2/§5.3）。"""
    errs = validate_input(params)
    if errs:
        return {"error": "输入校验失败", "details": errs}

    dv = params["design_variables"]
    mat = {**MATERIAL_REFERENCE, **(params.get("material") or {})}
    lc = params["load_case"]
    case_id = params["case_id"]
    solver = params["solver"]
    screws = int(dv["screw_count"])

    model = build_model(dv, params.get("fixed_envelope"), mat)
    resp_a = solve_truss(model, lc, mat)     # 块 A 简化
    resp_b = solve_frame(model, lc, mat)     # 块 B 有限元

    # 主响应取求解器对应维度（surrogate 走数据集插值，此处 fallback 到 A）
    primary = resp_b if solver in ("midas", "simplified") else resp_a
    if solver == "surrogate":
        primary = resp_a

    criteria = evaluate_criteria(model, primary, params, mat)
    comp = compare_dimensions(resp_a, resp_b)
    eb = error_budget(comp["max_rel_error"], mat.get("value_kind", "reference"))

    # 输出 JSON（§5.3）：数值来自内核，不前端硬编码
    # C-1 柱脚脱开：上拔力 < 螺钉抗拔能力。margin 以力表示（能力-上拔），>0 安全。
    pull_cap = screws * ASSUMPTIONS["screw_pullout_N"]
    uplift = max(0.0, -primary["min_foot_FZ_N"])
    lift_off_margin = round(pull_cap - uplift, 4)
    responses = {
        "deflection_mm": primary["max_hang_deflection_mm"],
        "member_stress_MPa": primary["max_abs_stress_MPa"],
        "support_reaction_N": primary["reactions"][model["feet"][0]],
        "lift_off_margin": lift_off_margin,
        "top_sway_mm": primary["top_sway_mm"],
        "min_foot_FZ_N": primary["min_foot_FZ_N"],
        "pullout_capacity_N": pull_cap,
        "uplift_N": round(uplift, 4),
    }
    out = {
        "schema_version": SCHEMA_VERSION,
        "case_id": case_id,
        "load_case": lc,
        "solver": solver,
        "responses": responses,
        "criteria": criteria,
        "error_budget": eb["error_budget"],
        "max_error": eb["max_error"],
        "meta": {
            "solver": solver,
            "dataset_version": DATASET_VERSION,
            "generated_by": params.get("generated_by", "human"),
            "verified_by": params.get("verified_by", ""),
            "model": model["metrics"],
            "assumptions": "全部建模假定见 schema.ASSUMPTIONS，均待标定",
            "failure_sequence": failure_sequence(criteria),
            "dimension_compare": comp["rows"],
        },
    }
    # 内部附详细反力/内力，供网页逐点核实（不进 D-02 静态包对外 JSON 简化版）
    out["_debug"] = {"reactions": primary["reactions"],
                     "member_forces": primary["member_forces"],
                     "resp_a": {k: v for k, v in resp_a.items() if k != "u"},
                     "resp_b": {k: v for k, v in resp_b.items() if k != "u"},
                     "nodes": model["nodes"], "bars": model["bars"],
                     "hangs": model["hangs"], "feet": model["feet"]}
    return out


def solve_all_cases(params: dict) -> dict:
    """对同一设计变量跑三级工况，供网页验证页/数据集生成。"""
    result = {}
    for lc in LOAD_CASES:
        p = dict(params)
        p["load_case"] = lc
        p["case_id"] = f"{params['case_id']}__{lc}"
        result[lc] = solve(p)
    return result


def deviation_rows(out: dict) -> list[dict]:
    """从 solve 输出取偏差表行（实测列留空）。"""
    return out["meta"]["dimension_compare"]


def main() -> None:
    ap = argparse.ArgumentParser(description="输电塔结构分析内核 CLI")
    ap.add_argument("--input", required=True, help="输入参数 JSON 路径")
    ap.add_argument("--out", help="输出结果 JSON 路径（缺省打印到 stdout）")
    ap.add_argument("--all-cases", action="store_true", help="跑三级工况")
    args = ap.parse_args()

    params = json.loads(Path(args.input).read_text(encoding="utf-8"))
    result = solve_all_cases(params) if args.all_cases else solve(params)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"written: {args.out}")
    else:
        print(text)


if __name__ == "__main__":
    main()
