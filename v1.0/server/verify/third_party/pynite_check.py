# server/verify/third_party/pynite_check.py
# V&V 第 1 层证据：第三方独立有限元求解器（PyNiteFEA）对封闭解算例的独立复算。
# 与 server/verify/benchmarks.js 使用完全相同的物理输入（N-mm-MPa 单位制），
# 但代码、语言、线性代数栈完全独立（Python + numpy/scipy）。
# 结果写入 server/verify/results/third-party-latest.json；任一算例 fail 则退出码 1。
import hashlib
import json
import os
import platform
import sys
import datetime

from Pynite import FEModel3D
import Pynite

# —— 与 Node 侧 benchmarks.js 严格一致的常量 ——
G_MS2 = 9.80665
E_MPA = 6000.0
NU = 0.3
G_MPA = E_MPA / (2.0 * (1.0 + NU))
A_MM2 = 9.0          # SECTIONS['3x3'].A_mm2
I_MM4 = 6.75         # SECTIONS['3x3'].I_min_mm4
J_MM4 = 11.4         # 方形 3x3 实心截面 St.Venant 扭转常数近似值；本组算例无扭矩，不影响结论
TOL_TIGHT = 1e-9
TOL_SOFT = 1e-7      # 留余量给不同线性代数后端的舍入，仍远小于工程 5% 阈值


def rel_err(actual, expected):
    if abs(expected) < 1e-12:
        return abs(actual - expected)
    return abs((actual - expected) / expected)


def input_hash(payload):
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:16]


def new_model():
    m = FEModel3D()
    m.add_material("mat", E=E_MPA, G=G_MPA, nu=NU, rho=0.0)
    m.add_section("sec", A=A_MM2, Iy=I_MM4, Iz=I_MM4, J=J_MM4)
    return m


def axial(member, x=0.0):
    # PyNite 3.x：节点位移/杆件内力均按荷载组合名取值；分析时自动生成 'Combo 1'（=1.0×Case 1）
    return member.axial(x, "Combo 1")


results = []


def record(cid, name, basis, formula, expected, actual, tol, payload):
    e = float(rel_err(actual, expected))
    results.append({
        "id": cid,
        "name": name,
        "basis": basis,
        "formula": formula,
        "expected": float(expected),
        "actual": float(actual),
        "rel_err": e,
        "tol": tol,
        "pass": bool(e <= tol),
        "evidence_level": "THIRD_PARTY_SOLVER",
        "input_hash": input_hash(payload),
        "input": payload,
    })


# —— T1 单杆轴向拉伸：δ=FL/(EA)（对应 Node B1/B3） ——
L1, F1 = 300.0, G_MS2
m = new_model()
m.add_node("n1", 0, 0, 0)
m.add_node("n2", 0, 0, L1)
m.add_member("b1", "n1", "n2", "mat", "sec")
m.def_support("n1", True, True, True, True, True, True)
m.add_node_load("n2", "FZ", -F1, "Case 1")
m.analyze(log=False, check_stability=False)
d_exp1 = F1 * L1 / (E_MPA * A_MM2)
d_act1 = abs(m.nodes["n2"].DZ["Combo 1"])
record("T1", "PyNite 单杆轴向拉伸 δ=FL/(EA)", "材料力学一维弹性精确解（第三方求解器独立复算）",
       "F*L/(E*A)", d_exp1, d_act1, TOL_TIGHT,
       {"L_mm": L1, "A_mm2": A_MM2, "E_MPa": E_MPA, "F_N": F1, "fix": ["n1:6DOF"]})
record("T1b", "PyNite 单杆轴力 N=F", "截面法平衡", "N = F",
       F1, abs(axial(m.members["b1"])), TOL_SOFT, {"F_N": F1})

# —— T2 悬臂梁端载：δ=PL³/(3EI)（对应 Node B2） ——
L2, kg2 = 100.0, 0.01
P2 = kg2 * G_MS2
m = new_model()
m.add_node("n1", 0, 0, 0)
m.add_node("n2", L2, 0, 0)
m.add_member("b1", "n1", "n2", "mat", "sec")
m.def_support("n1", True, True, True, True, True, True)
m.add_node_load("n2", "FZ", -P2, "Case 1")
m.analyze(log=False, check_stability=False)
d_exp2 = P2 * L2 ** 3 / (3.0 * E_MPA * I_MM4)
d_act2 = abs(m.nodes["n2"].DZ["Combo 1"])
record("T2", "PyNite 悬臂梁端部横向挠度 δ=PL³/(3EI)", "Euler-Bernoulli 梁理论（三次形函数单元节点位移精确）",
       "P*L^3/(3*E*I)", d_exp2, d_act2, TOL_TIGHT,
       {"L_mm": L2, "I_mm4": I_MM4, "E_MPa": E_MPA, "P_N": P2})

# —— T3 铰接 V 形桁架（含出平面零力稳定杆，对应 Node B4）：N=P/(2sinθ) ——
a, h, P3 = 100.0, 100.0, 10.0
m = new_model()
for nid, x, y, z in [("A", -a, 0, 0), ("B", a, 0, 0), ("D", 0, 100, 0), ("C", 0, 0, h)]:
    m.add_node(nid, x, y, z)
for mid, i, j in [("AC", "A", "C"), ("BC", "B", "C"), ("DC", "D", "C")]:
    m.add_member(mid, i, j, "mat", "sec")
    # 两端释放弯曲转动自由度 → 桁架二力杆；保留扭转 Rx 以避免节点转动自由度成为机构（无扭矩，不影响轴力结果）
    m.def_releases(mid, Ryi=True, Rzi=True, Ryj=True, Rzj=True)
for nid in ("A", "B", "D"):
    m.def_support(nid, True, True, True, True, True, True)
m.add_node_load("C", "FZ", -P3, "Case 1")
m.analyze(log=False, check_stability=False)
import math
Lb = math.hypot(a, h)
sin_t = h / Lb
n_exp = -P3 / (2.0 * sin_t)
d_exp3 = abs(n_exp) * Lb / (E_MPA * A_MM2) / sin_t
record("T3a", "PyNite 铰接桁架斜杆轴力 |N|=P/(2sinθ)（受压）", "节点 C 竖向平衡（静定唯一解，梁单元端部铰释放）",
       "|P/(2*sinθ)|；PyNite 约定拉力为正故输出 +7.071，Node 桁架求解器约定压力为负输出 -7.071，此处按绝对值核对",
       abs(n_exp), abs(axial(m.members["AC"])), TOL_SOFT,
       {"a_mm": a, "h_mm": h, "P_N": P3, "releases": "Ry/Rz both ends (Rx retained)",
        "signed_pynite_N": float(axial(m.members["AC"])), "sign_convention": "tension +"})
record("T3b", "PyNite 桁架顶点竖向位移（变形协调封闭解）", "ΔL/sinθ",
       "|N|*L/(E*A)/sinθ", d_exp3, abs(m.nodes["C"].DZ["Combo 1"]), TOL_SOFT,
       {"a_mm": a, "h_mm": h, "P_N": P3})
record("T3c", "PyNite 出平面稳定杆轴力为 0", "面内对称荷载下 uy=0",
       "N_DC = 0", 0.0, abs(axial(m.members["DC"])), TOL_SOFT,
       {"geometry": "planar-plus-out-of-plane"})

# —— 汇总落盘 ——
all_pass = all(r["pass"] for r in results)
report = {
    "suite": "third_party_cross_check",
    "generated_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "solver": {
        "name": "PyNiteFEA",
        "version": getattr(Pynite, "__version__", "unknown"),
        "module_path": os.path.dirname(Pynite.__file__),
        "language": "Python " + platform.python_version(),
        "platform": platform.platform(),
        "evidence_note": "独立第三方开源有限元库，与产品内核（Node/JS）无共享代码或线性代数栈",
    },
    "unit_system": "N-mm-MPa",
    "shared_constants": {"g_m_s2": G_MS2, "E_MPa": E_MPA, "A_mm2": A_MM2, "I_mm4": I_MM4, "nu": NU},
    "passed": sum(1 for r in results if r["pass"]),
    "total": len(results),
    "all_pass": all_pass,
    "cases": results,
}
out_dir = os.path.join(os.path.dirname(__file__), "..", "results")
os.makedirs(out_dir, exist_ok=True)
out_path = os.path.normpath(os.path.join(out_dir, "third-party-latest.json"))
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=2)

for r in results:
    print(("PASS " if r["pass"] else "FAIL ") + f"{r['id']:<4} {r['name']}  "
          f"expected={r['expected']:.10g} actual={r['actual']:.10g} "
          f"rel_err={r['rel_err']:.3e} tol={r['tol']:.0e} [{r['evidence_level']}]")
print(f"{report['passed']}/{report['total']} passed · all_pass={str(all_pass).lower()}")
print("报告:", os.path.relpath(out_path).replace("\\", "/"))
sys.exit(0 if all_pass else 1)

