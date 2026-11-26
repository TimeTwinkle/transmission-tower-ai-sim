"""MACA 10 分钟现场包：一键跑 AutoCAD DXF/参数 -> MIDAS 官方 MAPI -> AI 审查迭代 -> 报告。

直接运行：
    python maca_demo10.py
或：
    .\\maca_demo10.ps1
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MACA = ROOT / "maca"


def ensure_python() -> str:
    # 优先用你本机已确认有依赖的 venv
    candidates = [
        r"D:\hermes\hermes-agent\venv\Scripts\python.exe",
        "python",
        "python3",
    ]
    for c in candidates:
        try:
            subprocess.run([c, "--version"], capture_output=True, text=True, check=True)
            return c
        except Exception:
            continue
    return "python"


def main() -> int:
    py = ensure_python()
    cmd = [
        py,
        str(MACA / "run_full_demo.py"),
        str(ROOT / "勒勒车2-2.dxf"),
        "--engine",
        "MIDAS(NX)",
        "--override",
        str(MACA / "demo_params.json"),
        "--out-dir",
        str(MACA / "logs"),
    ]
    print("Running:", " ".join(cmd))
    return subprocess.call(cmd, cwd=str(MACA))


if __name__ == "__main__":
    raise SystemExit(main())
