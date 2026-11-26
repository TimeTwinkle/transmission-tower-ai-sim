# -*- coding: utf-8 -*-
"""可复现地生成「输电塔验证台_全量交付包」ZIP。
源：① 可部署应用 ② 需求书 ③ 参考材料 ④ 原始参赛 zip ⑤ 桌面111真实资料 ⑥ maca 工作区核心。
排除：venv / node_modules / __pycache__ / 诊断 zip / 系统缓存目录。
用法：python tools_build_delivery_zip.py
"""
import os, pathlib, zipfile, datetime

BASE = pathlib.Path(__file__).resolve().parent.parent  # 学习板块
OUT = BASE / '输电塔验证台_全量交付包_20261121.zip'
ROOT = '输电塔验证台_全量交付包'

DESKTOP111 = pathlib.Path(r'C:\Users\TimeTwinkle\Desktop\111')
MACA = pathlib.Path(r'D:\AIToolboxConsole\maca')
MATCH_ZIP = pathlib.Path(r'D:\AIToolboxConsole\agnes harness  maca\本科生组-U428-新未来-柯希鑫.zip')
APP = BASE / 'AI力学输电塔网页'
REF = BASE / '参考材料_MACA'
REQ = BASE / '需求书_v0.3.md'

DROP_DIRS = {'node_modules', '.venv', '__pycache__', '.git', '%SystemDrive%', 'pptx_extract'}
DROP_FILE_EXTS = {'.pyc', '.log', '.pid'}
DROP_FILE_NAMES = {'api_solve_test.json', 'http_test.json', 'srv_test.log', 'srv_run.log', '.DS_Store'}


def excluded(rel: str, name: str, suffix: str) -> bool:
    parts = rel.replace('\\', '/').split('/')
    if any(d in DROP_DIRS for d in parts): return True
    if suffix.lower() in DROP_FILE_EXTS: return True
    if name in DROP_FILE_NAMES: return True
    if name.startswith('agh-diagnostics-') and name.endswith('.zip'): return True
    return False


def add_tree(entries, src: pathlib.Path, arc: str):
    if not src.exists():
        print('  [缺失]', src); return
    n = 0
    for p in sorted(src.rglob('*')):
        if not p.is_file(): continue
        rel = str(p.relative_to(src))
        if excluded(rel, p.name, p.suffix): continue
        entries.append((p, f'{arc}/{rel.replace(chr(92), "/")}'))
        n += 1
    print(f'  + {arc}: {n} 文件')


def main():
    entries = []

    # 总说明与差异清单
    entries.append((BASE / '_PACK_README.md', f'{ROOT}/README_先看我.md'))
    diff = BASE / '_PACK_DIFF_20261121.md'
    if diff.exists(): entries.append((diff, f'{ROOT}/本次补齐清单_20261121.md'))

    print('收集源目录…')
    add_tree(entries, APP, f'{ROOT}/01_可部署应用')
    if REQ.exists(): entries.append((REQ, f'{ROOT}/02_需求书/{REQ.name}'))
    add_tree(entries, REF, f'{ROOT}/03_参考材料_MACA')
    if MATCH_ZIP.exists(): entries.append((MATCH_ZIP, f'{ROOT}/04_原始参赛包/{MATCH_ZIP.name}'))
    add_tree(entries, DESKTOP111, f'{ROOT}/05_真实项目资料_Desktop111')
    add_tree(entries, MACA, f'{ROOT}/06_MACA工作区核心')

    # 去重（同一 arcname 只保留一次）
    seen, uniq = set(), []
    for src, arc in entries:
        if arc in seen: continue
        seen.add(arc); uniq.append((src, arc))

    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=4) as z:
        for src, arc in uniq:
            z.write(src, arc)

    size = OUT.stat().st_size
    print(f'\n打包完成: {OUT}')
    print(f'文件数: {len(uniq)}   ZIP 大小: {size/1024/1024:.1f} MB')
    tops = sorted({a.split('/')[1] for _, a in uniq if a.startswith(ROOT + '/') and '/' in a[len(ROOT)+1:]})
    print('顶层结构:', tops)
    # 完整性自检
    with zipfile.ZipFile(OUT) as z:
        bad = z.testzip()
        print('CRC 自检:', 'PASS' if bad is None else 'FAIL ' + bad)


if __name__ == '__main__':
    main()
