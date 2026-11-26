# -*- coding: utf-8 -*-
"""build_html.py — 把内嵌数据注入模板，生成自包含单文件 index.html。

数据流：data/dataset.csv → embedded.js/config.js/member_demo.js → 本脚本 → index.html
交付前清空全部假数据：模板中无假数据，所有数值来自数据集片段（§5.10）。
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read(p: str) -> str:
    return (ROOT / p).read_text(encoding="utf-8")


def main() -> None:
    tpl = read("index.template.html")
    config = read("data/config.js")
    dataset = read("data/embedded.js")
    member = read("data/member_demo.js")

    html = (tpl.replace("__DATA_CONFIG__", config)
               .replace("__DATASET__", dataset)
               .replace("__MEMBER_DATA__", member))

    # 断言：无残留占位符、无外部网络请求（NFR-05）
    assert "__DATA_" not in html and "__MEMBER_DATA__" not in html, "占位符未替换"
    forbidden = ["http://", "https://", "cdn.", "<script src=", "@import"]
    hits = [f for f in forbidden if f in html]
    assert not hits, f"检测到外部依赖: {hits}"

    out = ROOT / "index.html"
    out.write_text(html, encoding="utf-8")
    print(f"wrote {out} ({len(html)} bytes), 自包含/零外部请求")


if __name__ == "__main__":
    main()
