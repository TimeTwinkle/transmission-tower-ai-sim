# -*- coding: utf-8 -*-
"""adapters/midas.py — MIDASAdapter（占位，不造假）。

需求书 §9.7：本轮资料未覆盖 MIDAS 能否被脚本驱动、依赖能否上公网，
一律不得写成结论。本适配器提供接口骨架与 MCT 命令生成（不执行），
批量求解/结果回读方法显式抛出 NotImplemented，等待委托方确认环境后接入。
依据 B1 降级：不依赖 MIDAS，块 A 已升为第二维度，对照链条不断。
"""
from __future__ import annotations

try:
    from .base import SolverAdapter  # 包导入
except ImportError:
    from base import SolverAdapter  # 脚本直跑


class MIDASAdapter(SolverAdapter):
    name = "midas"

    def __init__(self, mct_dir: str | None = None):
        self.mct_dir = mct_dir

    def supports(self) -> bool:
        # 未核实环境，不宣称可用
        return False

    def generate_mct(self, model_data: dict) -> str:
        """生成 MCT 命令文本（纯文本，不执行、不联网）。"""
        dv = model_data["design_variables"]
        lines = [
            "*NODE",
            "; 节点由 core.geometry 参数化生成，MCT 样本见 data/mct/",
            "*ELEMENT",
            f"; SECTION {dv['section_id']}  taper {dv['taper_ratio']}  "
            f"overhang {dv['arm_overhang_mm']}  screws {dv['screw_count']}",
            "*LOAD",
            "; 三级工况荷载见 schema.LOAD_CASES（4/6/12 kg），持荷 10s",
        ]
        return "\n".join(lines)

    def solve(self, model_data: dict) -> dict:
        raise NotImplementedError(
            "MIDAS 批量求解与结果回读未接入：环境能力待委托方确认（需求书 §9.7 第1/3项）。"
            "当前对照由 core 的块A(桁架)↔块B(刚架)两维度承担，链条不断。"
        )
