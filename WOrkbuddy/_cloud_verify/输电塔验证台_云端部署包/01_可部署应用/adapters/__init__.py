"""adapters/__init__.py — 适配器包导出。"""
from .base import SolverAdapter
from .simplified import SimplifiedAdapter
from .surrogate import SurrogateAdapter
from .midas import MIDASAdapter

__all__ = ["SolverAdapter", "SimplifiedAdapter", "SurrogateAdapter", "MIDASAdapter"]
