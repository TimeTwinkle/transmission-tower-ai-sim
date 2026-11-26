# -*- coding: utf-8 -*-
"""adapters/base.py — SolverAdapter 统一求解接口（规范性规定 §5.4）。

依据 markdown_3：所有具体求解器通过该接口被调度，AI 不绑定任何具体软件；
SolverAdapter.solve(model_data) → 标准化 JSON。改动锁在扩展层，核心循环不动（note_44）。
"""
from __future__ import annotations

from abc import ABC, abstractmethod


class SolverAdapter(ABC):
    """软件可插拔的统一求解接口。子类实现 solve。"""

    name = "base"

    @abstractmethod
    def solve(self, model_data: dict) -> dict:
        """输入模型数据 dict，输出标准化结果 dict。"""
        raise NotImplementedError

    def supports(self) -> bool:
        return True
