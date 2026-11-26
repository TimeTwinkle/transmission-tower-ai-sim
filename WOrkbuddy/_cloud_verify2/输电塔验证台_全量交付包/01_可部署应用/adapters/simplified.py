# -*- coding: utf-8 -*-
"""adapters/simplified.py — SimplifiedAdapter（块 A 直接刚度法，调 core.solve）。"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from solve import solve as core_solve  # noqa: E402
try:
    from .base import SolverAdapter  # 包导入
except ImportError:
    from base import SolverAdapter  # 脚本直跑


class SimplifiedAdapter(SolverAdapter):
    name = "simplified"

    def solve(self, model_data: dict) -> dict:
        p = dict(model_data)
        p["solver"] = "simplified"
        return core_solve(p)
