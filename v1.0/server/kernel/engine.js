"use strict";
var Engine = (() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // ../../tower_app/server/core/schema.js
  var require_schema = __commonJS({
    "../../tower_app/server/core/schema.js"(exports, module) {
      "use strict";
      var SCHEMA_VERSION = "1.0";
      var DATASET_VERSION = "1.0.0-baseline";
      var FIXED_ENVELOPE = {
        tower_height_mm: 600,
        base_mm: [200, 200],
        top_mm: [50, 50],
        arm_total_mm: 500,
        arm_bottom_mm: 400,
        arm_high_mm: 85,
        base_plate_mm: [300, 300],
        hang_distance_mm: 500,
        hang_tol_mm: 10,
        screw_d_mm: 4,
        screw_max: 8
      };
      var MATERIAL_REFERENCE = {
        density_g_cm3: 0.8,
        tensile_MPa: 60,
        compressive_MPa: 30,
        E_GPa: 6,
        system: "bamboo_custom"
      };
      var SECTIONS = {
        "2x2": { b_mm: 2, h_mm: 2, A_mm2: 4, I_min_mm4: 1.333333, source: "word_19 \u7AF9\u6746 930\xD72\xD72.0" },
        "3x3": { b_mm: 3, h_mm: 3, A_mm2: 9, I_min_mm4: 6.75, source: "word_19 \u7AF9\u6746 930\xD73\xD73.0" },
        "6x1": { b_mm: 6, h_mm: 1, A_mm2: 6, I_min_mm4: 0.5, source: "word_19 \u7AF9\u6746 930\xD76\xD71.0" },
        bark_single: { b_mm: 20, h_mm: 0.2, A_mm2: 4, I_min_mm4: 0.013333, source: "word_19 \u7AF9\u76AE 0.20mm \u5355\u5C42\uFF1B\u6298\u7B97\u5BBD\u5EA6 20mm \u4E3A\u5EFA\u6A21\u5047\u5B9A\uFF08\u5F85\u6807\u5B9A\uFF09" },
        bark_double: { b_mm: 20, h_mm: 0.35, A_mm2: 7, I_min_mm4: 0.071458, source: "word_19 \u7AF9\u76AE 0.35mm \u53CC\u5C42\uFF1B\u6298\u7B97\u5BBD\u5EA6 20mm \u4E3A\u5EFA\u6A21\u5047\u5B9A\uFF08\u5F85\u6807\u5B9A\uFF09" },
        // \u5C01\u95ED\u622A\u9762\uFF08\u7BB1\u5F62 / \u5706\u7BA1\uFF09\uFF1A\u4E3A\u56DE\u7B54\u300C\u6539\u622A\u9762\u80FD\u5426\u901A\u8FC7 C-3\u300D\u800C\u8865\uFF0C\u51E0\u4F55\u4E0E I \u7531\u516C\u5F0F\u5B9E\u7B97\uFF1B\u89C4\u683C\u4E3A\u81EA\u8BBE\u6838\u5BF9\u6863
        // \u7BB1\u5F62: I=(b*h^3-(b-2t)(h-2t)^3)/12, A=b*h-(b-2t)(h-2t)
        // \u5706\u7BA1: I=pi*(d^4-(d-2t)^4)/64, A=pi*(d^2-(d-2t)^2)/4
        "box_5x5x0.4": { b_mm: 5, h_mm: 5, t_mm: 0.4, A_mm2: 7.36, I_min_mm4: 26.1525, family: "box", source_kind: "modelling_assumption", source: "\u81EA\u8BBE\u6838\u5BF9\u6863\uFF1A\u7BB1\u5F62 5\u00D75 \u58C1\u539A 0.4mm" },
        "box_6x6x0.5": { b_mm: 6, h_mm: 6, t_mm: 0.5, A_mm2: 11, I_min_mm4: 55.9167, family: "box", source_kind: "modelling_assumption", source: "\u81EA\u8BBE\u6838\u5BF9\u6863\uFF1A\u7BB1\u5F62 6\u00D76 \u58C1\u539A 0.5mm" },
        "box_10x10x1": { b_mm: 10, h_mm: 10, t_mm: 1, A_mm2: 36, I_min_mm4: 492, family: "box", source_kind: "modelling_assumption", source: "\u81EA\u8BBE\u6838\u5BF9\u6863\uFF1A\u7BB1\u5F62 10\u00D710 \u58C1\u539A 1.0mm" },
        "tube_10x1": { b_mm: 10, h_mm: 10, t_mm: 1, A_mm2: 28.2743, I_min_mm4: 289.8119, family: "tube", source_kind: "modelling_assumption", source: "\u81EA\u8BBE\u6838\u5BF9\u6863\uFF1A\u5706\u7BA1 \u5916\u5F8410 \u58C1\u539A1.0mm" }
      };
      // 截面几何实算：形状 + 外形尺寸 + 壁厚 → A / I_min / 回转半径 r（不查表）
      // box  : A=b·h−(b−2t)(h−2t) ; Ix=(b·h³−(b−2t)(h−2t)³)/12 ; Iy=(h·b³−(h−2t)(b−2t)³)/12
      // tube : A=π(d²−(d−2t)²)/4 ; I=π(d⁴−(d−2t)⁴)/64
      // rect : A=b·h ; Ix=b·h³/12 ; Iy=h·b³/12
      // bark_single : A=w·t ; I_min=w·t³/12
      // bark_double : 两层同向叠合、按完全共同工作（无层间滑移）假定 A=w·2t ; I_min=w·(2t)³/12
      function sectionFromSpec(spec) {
        const s = spec || {};
        const shape = String(s.shape || "box").toLowerCase();
        const num = (v) => (v === "" || v == null ? NaN : Number(v));
        let b = num(s.b_mm);
        if (!Number.isFinite(b) && Number.isFinite(num(s.side_mm))) b = num(s.side_mm);
        let h = num(s.h_mm);
        if (!Number.isFinite(h) && Number.isFinite(b)) h = b;
        let t = num(s.t_mm);
        let d = num(s.d_mm);
        if (!Number.isFinite(d) && Number.isFinite(num(s.diameter_mm))) d = num(s.diameter_mm);
        let w = num(s.w_mm);
        if (!Number.isFinite(w) && Number.isFinite(num(s.band_mm))) w = num(s.band_mm);
        if (!Number.isFinite(w) && Number.isFinite(b)) w = b;
        const err = [];
        let A = NaN, Ix = NaN, Iy = NaN, depth = NaN, label = "";
        if (shape === "box") {
          if (!(b > 0 && h > 0 && t > 0 && 2 * t < Math.min(b, h))) err.push("箱形需 b>0、h>0、t>0 且 2t<min(b,h)");
          else {
            const bi = b - 2 * t, hi = h - 2 * t;
            A = b * h - bi * hi;
            Ix = (b * Math.pow(h, 3) - bi * Math.pow(hi, 3)) / 12;
            Iy = (h * Math.pow(b, 3) - hi * Math.pow(bi, 3)) / 12;
            depth = Ix <= Iy ? h : b;
            label = "箱形 " + b + "×" + h + " t" + t;
          }
        } else if (shape === "tube") {
          if (!(d > 0 && t > 0 && 2 * t < d)) err.push("圆管需 d>0、t>0 且 2t<d");
          else {
            const di = d - 2 * t;
            A = Math.PI * (d * d - di * di) / 4;
            Ix = Math.PI * (Math.pow(d, 4) - Math.pow(di, 4)) / 64;
            Iy = Ix;
            depth = d;
            label = "圆管 φ" + d + " t" + t;
          }
        } else if (shape === "rect" || shape === "solid") {
          if (!(b > 0 && h > 0)) err.push("实心矩形需 b>0、h>0");
          else {
            A = b * h;
            Ix = b * Math.pow(h, 3) / 12;
            Iy = h * Math.pow(b, 3) / 12;
            depth = Ix <= Iy ? h : b;
            label = "实心 " + b + "×" + h;
          }
        } else if (shape === "bark_single" || shape === "bark_double") {
          if (!(w > 0 && t > 0)) err.push("竹皮需带宽 w>0、单层厚 t>0");
          else {
            const tt = shape === "bark_double" ? 2 * t : t;
            A = w * tt;
            Ix = w * Math.pow(tt, 3) / 12;
            Iy = tt * Math.pow(w, 3) / 12;
            depth = Ix <= Iy ? tt : w;
            label = (shape === "bark_double" ? "竹皮双层" : "竹皮单层") + " 宽" + w + " 厚" + tt;
          }
        } else {
          err.push("截面形状必须为 box / tube / rect / bark_single / bark_double");
        }
        if (err.length) return { ok: false, error: err.join("；") };
        const Imin = Math.min(Ix, Iy), Imax = Math.max(Ix, Iy);
        return {
          ok: true, shape, label,
          b_mm: depth, h_mm: h, t_mm: t, d_mm: d, w_mm: w,
          A_mm2: A, I_min_mm4: Imin, I_max_mm4: Imax,
          r_mm: Math.sqrt(Imin / A),
          formula: shape === "box" ? "Ix=(b·h³−(b−2t)(h−2t)³)/12 ; Iy=(h·b³−(h−2t)(b−2t)³)/12 ; A=b·h−(b−2t)(h−2t)"
            : shape === "tube" ? "I=π(d⁴−(d−2t)⁴)/64 ; A=π(d²−(d−2t)²)/4"
            : (shape === "rect" || shape === "solid") ? "Ix=b·h³/12 ; Iy=h·b³/12 ; A=b·h"
            : "I_min=w·t_total³/12 ; A=w·t_total（双层 t_total=2t，完全共同工作假定）",
          source_kind: "user_input"
        };
      }
      var G_MS2 = 9.80665;
      var LOAD_CASES = {
        level1_4kg_sym: { kg_left: 2, kg_right: 2, hold_s: 10, label: "\u4E00\u7EA7 4kg \u5BF9\u79F0" },
        level2_6kg_asym: { kg_left: 4, kg_right: 2, hold_s: 10, label: "\u4E8C\u7EA7 6kg \u4E0D\u5BF9\u79F0" },
        level3_12kg_sym: { kg_left: 6, kg_right: 6, hold_s: 10, label: "\u4E09\u7EA7 12kg \u5BF9\u79F0" }
      };
      function resolveLoadCase(lc, customLoads) {
        if (LOAD_CASES[lc]) return LOAD_CASES[lc];
        if (customLoads && typeof customLoads === "object" && Number.isFinite(customLoads.kg_left) && Number.isFinite(customLoads.kg_right)) {
          return {
            kg_left: customLoads.kg_left,
            kg_right: customLoads.kg_right,
            hold_s: customLoads.hold_s || 10,
            label: "\u81EA\u5B9A\u4E49",
            custom: true
          };
        }
        return null;
      }
      // 每条判据标注：threshold（阈值数值）、threshold_source（来源等级三态）、
      // formula（可倒推算式）、inputs（输入量取自哪里）。source_kind 枚举：
      //   SPEC_MANDATORY  —— 赛题原文硬约束
      //   MATERIAL_REFERENCE —— word_19 同类赛题竹材参考值（不得直接当设计值）
      //   MODELLING_ASSUMPTION —— 建模假定（待标定）
      //   EXPERIMENT_CALIBRATED —— 试验标定值（本版无）
      var CRITERIA_DEFS = [
        {
          id: "C-1", name: "\u67F1\u811A\u951A\u56FA\u6297\u62D4",
          threshold: "单颗抗拔力 screw_pullout_N 由 L1 声明（容量 = 颗数 × 单颗）；无内置值",
          formula: "R_c1 = max(-FZ_foot) / (n_screws_per_foot * N_pullout)",
          inputs: "FZ_foot = 四角底盘极端垂直反力，取最小值（抽动为负）",
          source_kind: "MODELLING_ASSUMPTION",
          threshold_source: "数值 L1 驱动（2026-12-01）：单颗抗拔力须由材料表/试验声明；螺钉数由结构设计变量给出；标准文件内不内置 100N/8 颗/4mm"
        },
        {
          id: "C-2", name: "杆件强度（抗压/抗拉）",
          threshold: "材料抗拉/抗压设计值由 L1 驱动：value_kind=design 直接使用，否则除以抗力分项系数 γ_R",
          formula: "R_c2 = max(|sigma_i|) / sigma_design ; sigma = N/A",
          inputs: "sigma_i = 每根杆的轴向应力，取绝对值最大",
          source_kind: "MATERIAL_REFERENCE",
          threshold_source: "材料特性 L1 驱动（2026-12-01）：value_kind=design 视为设计值；标准值/参考值须除 γ_R（规范级参数，按材料规范取值）；60/30MPa 仅为示例"
        },
        {
          id: "C-3", name: "压杆稳定（双控）",
          threshold: "稳定项 σ/(φ·σ_cr) 与屈服封顶 σ/f_cd 取大；φ 未给=纯 Euler 上界（标 upper_bound）；构造长细比仅在声明 slenderness_limit 时参与",
          formula: "R_c3 = max_i( max( sigma_i/(φ·π²E/λ_i²) , sigma_i/f_cd , λ_i/λ_limit ) )",
          inputs: "N_i = 第 i 根杆轴力；L_i = 计算长度；I_min_i = 最小轴惯性矩；φ = 稳定/缺陷系数；f_cd = 抗压设计值",
          source_kind: "STANDARD",
          threshold_source: "双控（2026-12-01）：① 曲线法 R=σ/(φ·f_cd)，φ 由稳定曲线库按材料体系选择（钢结构 a/b/c/d 就绪；木结构/竹材待录入，未就绪不猜→回落 ②）；② 回落 R=σ/(φ_imp·σ_cr)，无 φ_imp 即纯 Euler 上界并标 upper_bound；③ 屈服封顶 σ/f_cd；④ 构造长细比仅在声明时参与。单一 150 已剔除"
        },
        {
          id: "C-4", name: "整体抗倾覆",
          threshold: "抗倾覆稳定系数 FS_req 由 L1 声明（按规范工况取值）；无内置值",
          formula: "R_c4 = M_overturn / (M_resist / FS_req)",
          inputs: "W_total = 结构自重 + 内容垂直反力合计；b_base = 底盘对角线远；M_overturn = 左右加载不对称在底盘产生的力矩差",
          source_kind: "MODELLING_ASSUMPTION",
          threshold_source: "数值 L1 驱动（2026-12-01）：稳定系数按规范/工况由用户声明；内置 1.5 无出处，已不作兜底"
        },
        {
          id: "C-5", name: "横担挂点挠度",
          threshold: "挠度限值由 L1 声明（deflection_ratio_den 的 L/n，或 deflection_allow_mm 直接给）；H 取模型实际高度",
          formula: "R_c5 = delta_hang / delta_allow",
          inputs: "delta_hang = 挂点节点最大垂直位移（给空态方偏移，取绝对值）",
          source_kind: "SPEC_MANDATORY",
          threshold_source: "限值 L1 驱动（2026-12-01）：n 按构件类别取规范值；H 由模型几何实算，不再用赛题常量 600mm / 250"
        },
        {
          id: "C-6", name: "胶接节点剪力",
          threshold: "胶接抗剪强度 / 胶接面积由 L1 声明；无内置值",
          formula: "R_c6 = max_joint(V_joint) / V_allow",
          inputs: "V_joint = 节点处胶体受力（求自轴向力与剪力的合力）",
          source_kind: "MODELLING_ASSUMPTION",
          threshold_source: "数值 L1 驱动（2026-12-01）：胶接参数须由材料表或节点试验声明；2MPa/400mm² 仅为示例"
        }
      ];
      var ASSUMPTIONS = {
        poisson_ratio: 0.3,
        screw_pullout_N: 100,
        glue_shear_MPa: 2,
        glue_area_mm2: 400,
        overturn_FS_min: 1.5,
        bark_band_width_mm: 20,
        note: "\u4EE5\u4E0A\u4E3A\u5EFA\u6A21\u5047\u5B9A\uFF0C\u5747\u5F85\u6750\u6599/\u8282\u70B9\u53C2\u6570\u8BD5\u9A8C\u6807\u5B9A\uFF08\u672C\u7248\u672A\u6267\u884C\uFF0C\u89C1\u9700\u6C42\u4E66 \xA76.7\uFF09"
      };
      var SOLVERS = ["formula", "surrogate", "midas"];
      function validateInput(p) {
        const errs = [];
        if (!p || typeof p !== "object" || Array.isArray(p)) return ["\u8F93\u5165\u5FC5\u987B\u662F\u5BF9\u8C61"];
        if (p.schema_version !== SCHEMA_VERSION)
          errs.push(`schema_version \u5FC5\u987B\u4E3A ${SCHEMA_VERSION}`);
        if (!p.case_id || typeof p.case_id !== "string") errs.push("case_id \u5FC5\u987B\u4E3A\u975E\u7A7A\u5B57\u7B26\u4E32");
        const st = p.structure;
        if (!st || typeof st !== "object") return [...errs, "structure \u5FC5\u987B\u662F\u5BF9\u8C61"];
        const mat = p.material || {};
        // value_kind 语义（2026-12-01）：design=设计值（直接用）｜characteristic=标准值｜reference=参考值｜calibrated=实测标定
        if (mat.value_kind !== void 0 && !["design", "characteristic", "reference", "calibrated"].includes(mat.value_kind))
          errs.push("material.value_kind 必须为 design/characteristic/reference/calibrated");
        if (!SOLVERS.includes(p.solver)) errs.push(`solver \u5FC5\u987B\u4E3A ${SOLVERS.join(" / ")} \u4E4B\u4E00`);
        if (st.preset === "transmission_tower") {
          const dv = st.design_variables || {};
          const t = dv.taper_ratio;
          if (!Number.isFinite(t) || t < 0.125 || t > 0.16)
            errs.push("taper_ratio \u5FC5\u987B \u2208 [0.125, 0.160]");
          const oh = dv.arm_overhang_mm;
          if (!Number.isFinite(oh) || oh < 120 || oh > 280) errs.push("arm_overhang_mm \u5FC5\u987B \u2208 [120,280]");
          const ah = dv.arm_height_mm;
          if (!Number.isFinite(ah) || ah < 60 || ah > 110) errs.push("arm_height_mm \u5FC5\u987B \u2208 [60,110]");
          if (!SECTIONS[dv.section_id]) errs.push(`section_id \u5FC5\u987B\u4E3A ${Object.keys(SECTIONS).join(",")} \u4E4B\u4E00`);
          const sc = dv.screw_count;
          if (!Number.isInteger(sc) || sc < 0 || sc > FIXED_ENVELOPE.screw_max)
            errs.push("screw_count \u5FC5\u987B\u4E3A 0..8 \u7684\u6574\u6570");
          const lc = resolveLoadCase(p.load_case, p.custom_loads);
          if (!lc) errs.push("load_case \u975E\u6CD5\u4E14 custom_loads \u672A\u58F0\u660E kg_left/kg_right");
        } else if (st.preset === "generic") {
          if (!Array.isArray(st.nodes) || st.nodes.length < 2) errs.push("generic \u7ED3\u6784\u9700 \u22652 \u4E2A\u8282\u70B9");
          if (!Array.isArray(st.bars) || st.bars.length < 1) errs.push("generic \u7ED3\u6784\u9700 \u22651 \u6839\u6746");
          if (!Array.isArray(st.fixed_nodes) || st.fixed_nodes.length < 1) errs.push("generic \u7ED3\u6784\u9700 \u22651 \u4E2A\u56FA\u5B9A\u8282\u70B9");
          if (!Array.isArray(st.load_nodes) || st.load_nodes.length < 1) errs.push("generic \u7ED3\u6784\u9700 \u22651 \u4E2A\u52A0\u8F7D\u8282\u70B9");
          if (st.nodes && st.nodes.some((n) => ![n.x, n.y, n.z].every(Number.isFinite)))
            errs.push("\u6240\u6709\u8282\u70B9\u9700\u542B\u6709\u9650\u6570\u503C x/y/z");
          if (st.bars && st.bars.some((b) => !SECTIONS[b.section]))
            errs.push("\u6BCF\u6839\u6746\u7684 section \u5FC5\u987B\u5728\u622A\u9762\u5E93\u4E2D");
          if (!p.load_case && !p.custom_loads) errs.push("\u9700\u58F0\u660E load_case \u6216 custom_loads");
        } else {
          errs.push("structure.preset \u5FC5\u987B\u4E3A 'transmission_tower' \u6216 'generic'");
        }
        return errs;
      }
      function validateOutput(r) {
        const errs = [];
        if (!r || typeof r !== "object") return ["\u8F93\u51FA\u5FC5\u987B\u662F\u5BF9\u8C61"];
        for (const k of ["responses", "criteria", "error_budget", "meta", "max_error"])
          if (!(k in r)) errs.push(`\u8F93\u51FA\u7F3A\u5B57\u6BB5 ${k}`);
        if (Array.isArray(r.criteria) && r.criteria.length !== 6) errs.push("criteria \u5FC5\u987B\u6070\u4E3A 6 \u6761");
        return errs;
      }
      module.exports = {
        SCHEMA_VERSION,
        DATASET_VERSION,
        FIXED_ENVELOPE,
        MATERIAL_REFERENCE,
        SECTIONS,
        G_MS2,
        LOAD_CASES,
        CRITERIA_DEFS,
        ASSUMPTIONS,
        SOLVERS,
        resolveLoadCase,
        sectionFromSpec,
        validateInput,
        validateOutput
      };
    }
  });

  // ../../tower_app/server/core/geometry.js
  var require_geometry = __commonJS({
    "../../tower_app/server/core/geometry.js"(exports, module) {
      "use strict";
      var { FIXED_ENVELOPE, SECTIONS } = require_schema();
      function halfWidth(z, taper) {
        return FIXED_ENVELOPE.base_mm[0] / 2 - taper * z;
      }
      function round(x, n = 4) {
        const p = 10 ** n;
        return Math.round(x * p) / p;
      }
      function buildTowerModel(dv, mat) {
        const taper = Number(dv.taper_ratio);
        const overhang = Number(dv.arm_overhang_mm);
        const armH = Number(dv.arm_height_mm);
        const section = dv.section_id;
        const screws = parseInt(dv.screw_count, 10);
        const density = Number((mat || {}).density_g_cm3 || 0.8);
        const H = FIXED_ENVELOPE.tower_height_mm;
        const armZ = FIXED_ENVELOPE.arm_bottom_mm;
        const zLayers = [0, 200, armZ, Number(H)];
        const cornerXY = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
        const nodes = {};
        const bars = [];
        let barSeq = 0;
        function addBar(n1, n2, group) {
          const p = nodes[n1], q = nodes[n2];
          const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
          bars.push({
            id: `b${String(barSeq).padStart(3, "0")}`,
            n1,
            n2,
            group,
            L_mm: round(L, 4),
            section_id: section
          });
          barSeq++;
        }
        zLayers.forEach((z, zi) => {
          const a = halfWidth(z, taper);
          cornerXY.forEach(([sx, sy], ci) => {
            nodes[`n${zi}_${ci}`] = { x: round(sx * a), y: round(sy * a), z: round(z) };
          });
        });
        const feet = Array.from({ length: 4 }, (_, ci) => `n0_${ci}`);
        for (let zi = 0; zi < zLayers.length - 1; zi++)
          for (let ci = 0; ci < 4; ci++) addBar(`n${zi}_${ci}`, `n${zi + 1}_${ci}`, "column");
        for (let zi = 0; zi < zLayers.length; zi++)
          for (let ci = 0; ci < 4; ci++) addBar(`n${zi}_${ci}`, `n${zi}_${(ci + 1) % 4}`, "ring");
        for (let zi = 0; zi < zLayers.length - 1; zi++) {
          for (let ci = 0; ci < 4; ci++) {
            const nj = (ci + 1) % 4;
            addBar(`n${zi}_${ci}`, `n${zi + 1}_${nj}`, "brace");
            if (zi === 0) addBar(`n${zi}_${nj}`, `n${zi + 1}_${ci}`, "brace_x");
          }
        }
        const hangX = halfWidth(armZ, taper) + overhang;
        const ziArm = zLayers.indexOf(armZ);
        const rootIds = Array.from({ length: 4 }, (_, ci) => `n${ziArm}_${ci}`);
        const hangs = {};
        const arms = {};
        for (const [side, sign] of [["right", 1], ["left", -1]]) {
          const hid = `hang_${side}`;
          nodes[hid] = { x: round(sign * hangX), y: 0, z: round(armZ) };
          hangs[side] = hid;
          for (const rid of rootIds) addBar(rid, hid, "arm_cone");
          const zi200 = zLayers.indexOf(200);
          const lowerIds = sign > 0 ? [`n${zi200}_0`, `n${zi200}_1`] : [`n${zi200}_2`, `n${zi200}_3`];
          for (const lid of lowerIds) addBar(lid, hid, "arm_tie");
          arms[side] = { root: rootIds, hang: hid, lower: lowerIds };
        }
        const totalLen = bars.reduce((s, b) => s + b.L_mm, 0);
        const A = SECTIONS[section].A_mm2;
        const massG = totalLen * A / 1e3 * density + screws * 1;
        const centerDist = round(2 * hangX, 3);
        const envelopeHangOk = Math.abs(centerDist - FIXED_ENVELOPE.hang_distance_mm) <= FIXED_ENVELOPE.hang_tol_mm;
        const topHalf = halfWidth(H, taper);
        const envelopeTopOk = topHalf <= FIXED_ENVELOPE.top_mm[0] / 2 + 1e-6;
        const metrics = {
          n_nodes: Object.keys(nodes).length,
          n_bars: bars.length,
          total_length_mm: round(totalLen, 2),
          mass_g: round(massG, 3),
          hang_center_distance_mm: centerDist,
          envelope_hang_ok: envelopeHangOk,
          envelope_top_ok: envelopeTopOk,
          top_half_mm: round(topHalf, 3),
          section_area_mm2: A,
          form_note: "\u6A2A\u62C5\u56DB\u68F1\u9525/\u67F1\u8EAB\u56DB\u68F1\u53F0\u53E3\u5F84\uFF08markdown_17\uFF09\uFF1Bv1.0 96\u6746/36\u8282\u70B9/139g \u5F85\u6309\u65B0\u5F62\u5F0F\u590D\u6838"
        };
        return { nodes, bars, hangs, feet, arms, metrics };
      }
      function buildGenericModel(st) {
        const nodes = {};
        for (const n of st.nodes) nodes[n.id] = { x: n.x, y: n.y, z: n.z };
        const bars = st.bars.map((b, i) => ({
          id: b.id || `g${String(i).padStart(3, "0")}`,
          n1: b.n1,
          n2: b.n2,
          group: b.group || "generic",
          L_mm: round(Math.hypot(
            nodes[b.n2].x - nodes[b.n1].x,
            nodes[b.n2].y - nodes[b.n1].y,
            nodes[b.n2].z - nodes[b.n1].z
          ), 4),
          section_id: b.section
        }));
        const loadNodes = st.load_nodes;
        const hangs = {};
        loadNodes.forEach((ln, i) => {
          // 两个挂点按“右、左”命名，与荷载向量 kg_right/kg_left 对齐；更多挂点保留 L{i}
          hangs[i === 0 ? "right" : i === 1 ? "left" : `L${i}`] = ln.id;
        });
        const totalLen = bars.reduce((s, b) => s + b.L_mm, 0);
        const firstSec = bars[0].section_id;
        const A = SECTIONS[firstSec].A_mm2;
        // 质量按逐杆截面积分，而不是拿首杆面积乘全长（任意网格必须逐杆算）
        const density = Number((st.material || {}).density_g_cm3 || 0.8);
        let volume_mm3 = 0;
        for (const b of bars) volume_mm3 += b.L_mm * (SECTIONS[b.section_id] || SECTIONS['2x2']).A_mm2;
        return {
          nodes,
          bars,
          hangs,
          feet: st.fixed_nodes,
          arms: {},
          loadNodes,
          metrics: {
            n_nodes: Object.keys(nodes).length,
            n_bars: bars.length,
            total_length_mm: round(totalLen, 2),
            mass_g: round(volume_mm3 / 1e3 * density, 3),
            section_area_mm2: A,
            section_ids: Array.from(new Set(bars.map((b) => b.section_id))),
            mesh_kind: "generic",
            form_note: "\u901A\u7528\u6746\u7CFB\uFF08\u7528\u6237\u58F0\u660E\u6216 CAD/\u8BA1\u7B97\u4E66\u89E3\u6790\uFF09\uFF1B\u9010\u6746\u622A\u9762\u89C1 bars\uFF0C\u8D28\u91CF\u6309\u9010\u6746\u4F53\u79EF\u79EF\u5206"
          }
        };
      }
      module.exports = { halfWidth, buildTowerModel, buildGenericModel };
    }
  });

  // ../../tower_app/server/core/linalg.js
  var require_linalg = __commonJS({
    "../../tower_app/server/core/linalg.js"(exports, module) {
      "use strict";
      function zeros(m, n = m) {
        return Array.from({ length: m }, () => new Float64Array(n));
      }
      function eye(n, scale = 1) {
        const a = zeros(n);
        for (let i = 0; i < n; i++) a[i][i] = scale;
        return a;
      }
      function trace(a) {
        let s = 0;
        for (let i = 0; i < a.length; i++) s += a[i][i];
        return s;
      }
      function matmul(a, b) {
        const m = a.length, k = b.length, n = b[0].length;
        const c = zeros(m, n);
        for (let i = 0; i < m; i++) {
          for (let p = 0; p < k; p++) {
            const aip = a[i][p];
            if (aip === 0) continue;
            const bp = b[p];
            const ci = c[i];
            for (let j = 0; j < n; j++) ci[j] += aip * bp[j];
          }
        }
        return c;
      }
      function transpose(a) {
        const m = a.length, n = a[0].length;
        const t = zeros(n, m);
        for (let i = 0; i < m; i++)
          for (let j = 0; j < n; j++) t[j][i] = a[i][j];
        return t;
      }
      function submatrix(a, rows, cols) {
        const r = rows.length, c = cols.length;
        const out = zeros(r, c);
        for (let i = 0; i < r; i++)
          for (let j = 0; j < c; j++) out[i][j] = a[rows[i]][cols[j]];
        return out;
      }
      function dot(u, v) {
        let s = 0;
        for (let i = 0; i < u.length; i++) s += u[i] * v[i];
        return s;
      }
      function cross(a, b) {
        return [
          a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0]
        ];
      }
      function norm(v) {
        let s = 0;
        for (let i = 0; i < v.length; i++) s += v[i] * v[i];
        return Math.sqrt(s);
      }
      function solve(A, b) {
        const n = b.length;
        const a = Array.from({ length: n }, (_, i) => Float64Array.from(A[i]));
        const x = Float64Array.from(b);
        const scale = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          let mx = 0;
          for (let j = 0; j < n; j++) mx = Math.max(mx, Math.abs(a[i][j]));
          scale[i] = mx;
        }
        for (let col = 0; col < n - 1; col++) {
          let pivot = col, best = -1;
          for (let i = col; i < n; i++) {
            if (scale[i] === 0) continue;
            const ratio = Math.abs(a[i][col]) / scale[i];
            if (ratio > best) {
              best = ratio;
              pivot = i;
            }
          }
          if (best < 1e-14) throw new Error(`\u77E9\u9635\u8FD1\u5947\u5F02\uFF08\u5217 ${col} \u4E3B\u5143\u8FC7\u5C0F\uFF09\uFF0C\u65E0\u6CD5\u6C42\u89E3`);
          if (pivot !== col) {
            const t = a[pivot];
            a[pivot] = a[col];
            a[col] = t;
            const tb = x[pivot];
            x[pivot] = x[col];
            x[col] = tb;
            const ts = scale[pivot];
            scale[pivot] = scale[col];
            scale[col] = ts;
          }
          const apc = a[col][col];
          for (let i = col + 1; i < n; i++) {
            if (a[i][col] === 0) continue;
            const f = a[i][col] / apc;
            a[i][col] = 0;
            for (let j = col + 1; j < n; j++) a[i][j] -= f * a[col][j];
            x[i] -= f * x[col];
          }
        }
        if (Math.abs(a[n - 1][n - 1]) < 1e-14)
          throw new Error("\u77E9\u9635\u5947\u5F02\uFF08\u672B\u4E3B\u5143\u4E3A\u96F6\uFF09\uFF0C\u65E0\u6CD5\u6C42\u89E3");
        for (let i = n - 1; i >= 0; i--) {
          let s = x[i];
          for (let j = i + 1; j < n; j++) s -= a[i][j] * x[j];
          x[i] = s / a[i][i];
        }
        return x;
      }
      module.exports = {
        zeros,
        eye,
        trace,
        matmul,
        transpose,
        submatrix,
        dot,
        cross,
        norm,
        solve
      };
    }
  });

  // ../../tower_app/server/core/stiffness.js
  var require_stiffness = __commonJS({
    "../../tower_app/server/core/stiffness.js"(exports, module) {
      "use strict";
      var { SECTIONS, ASSUMPTIONS, G_MS2, resolveLoadCase } = require_schema();
      var L = require_linalg();
      function round(x, n = 4) {
        const p = 10 ** n;
        return Math.round(x * p) / p;
      }
      function sectionProps(sectionId, E_MPa) {
        const s = SECTIONS[sectionId];
        const I = s.I_min_mm4;
        const G = E_MPa / (2 * (1 + ASSUMPTIONS.poisson_ratio));
        return { A: s.A_mm2, I, J: 2 * I, E: E_MPa, G, b: s.b_mm };
      }
      function trussElement(p1, p2, EA) {
        const d = [p2.x - p1.x, p2.y - p1.y, p2.z - p1.z];
        const len = L.norm(d);
        const c = d.map((v) => v / len);
        const k = L.zeros(6, 6);
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++) {
            const v = EA / len * c[i] * c[j];
            k[i][j] += v;
            k[i + 3][j + 3] += v;
            k[i][j + 3] -= v;
            k[i + 3][j] -= v;
          }
        return { k, len, c };
      }
      function frameElement(p1, p2, props) {
        const d = [p2.x - p1.x, p2.y - p1.y, p2.z - p1.z];
        const len = L.norm(d);
        const ex = d.map((v) => v / len);
        let ref = [0, 0, 1];
        if (Math.abs(L.dot(ex, ref)) > 0.999) ref = [0, 1, 0];
        let ey = L.cross(ref, ex);
        const eyn = L.norm(ey);
        ey = ey.map((v) => v / eyn);
        const ez = L.cross(ex, ey);
        const R = [ex, ey, ez];
        const { E, G, A, I, J } = props;
        const k = L.zeros(12, 12);
        k[0][0] = k[6][6] = E * A / len;
        k[0][6] = k[6][0] = -E * A / len;
        k[3][3] = k[9][9] = G * J / len;
        k[3][9] = k[9][3] = -G * J / len;
        const a = 12 * E * I / len ** 3, b = 6 * E * I / len ** 2, cc = 4 * E * I / len, dd = 2 * E * I / len;
        k[1][1] += a;
        k[7][7] += a;
        k[1][7] += -a;
        k[7][1] += -a;
        k[1][5] += b;
        k[5][1] += b;
        k[7][5] += -b;
        k[5][7] += -b;
        k[1][11] += b;
        k[11][1] += b;
        k[7][11] += -b;
        k[11][7] += -b;
        k[5][5] += cc;
        k[11][11] += cc;
        k[5][11] += dd;
        k[11][5] += dd;
        k[2][2] += a;
        k[8][8] += a;
        k[2][8] += -a;
        k[8][2] += -a;
        k[2][4] += -b;
        k[4][2] += -b;
        k[8][4] += b;
        k[4][8] += b;
        k[2][10] += -b;
        k[10][2] += -b;
        k[8][10] += b;
        k[10][8] += b;
        k[4][4] += cc;
        k[10][10] += cc;
        k[4][10] += dd;
        k[10][4] += dd;
        const T = L.zeros(12, 12);
        for (let blk = 0; blk < 4; blk++)
          for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++) T[3 * blk + i][3 * blk + j] = R[i][j];
        const Rt = L.transpose(R);
        const tmp = L.zeros(12, 12);
        for (let bi = 0; bi < 4; bi++)
          for (let bj = 0; bj < 4; bj++) {
            const block = L.zeros(3, 3);
            for (let i = 0; i < 3; i++)
              for (let j = 0; j < 3; j++)
                for (let m = 0; m < 3; m++)
                  for (let n = 0; n < 3; n++)
                    block[i][j] += R[m][i] * k[3 * bi + m][3 * bj + n] * R[n][j];
            for (let i = 0; i < 3; i++)
              for (let j = 0; j < 3; j++) tmp[3 * bi + i][3 * bj + j] = block[i][j];
          }
        return { kg: tmp, kloc: k, T, len };
      }
      function buildLoadVector(model, dofPer, idx, params, ndof) {
        const F = new Float64Array(ndof);
        const lc = resolveLoadCase(params.load_case, params.custom_loads);
        if (!lc) throw new Error("\u672A\u89E3\u6790\u5230\u6709\u6548\u5DE5\u51B5");
        if (model.hangs && model.hangs.right && model.hangs.left) {
          F[dofPer * idx[model.hangs.right] + 2] -= lc.kg_right * G_MS2;
          F[dofPer * idx[model.hangs.left] + 2] -= lc.kg_left * G_MS2;
        } else if (model.loadNodes) {
          const ids = Object.values(model.hangs);
          if (ids[0] !== void 0) F[dofPer * idx[ids[0]] + 2] -= lc.kg_right * G_MS2;
          if (ids[1] !== void 0) F[dofPer * idx[ids[1]] + 2] -= lc.kg_left * G_MS2;
        }
        return F;
      }
      function assembleResponse(model, ids, idx, u, R, memberForces, kind) {
        const dofPer = kind === "space_frame" ? 6 : 3;
        const hangDisp = {};
        for (const [side, hid] of Object.entries(model.hangs))
          hangDisp[side] = round(u[dofPer * idx[hid] + 2], 5);
        // 顶部标高取真实网格最高点，不再写死 600（生成器可改塔高）
        const zMax = Math.max(...Object.values(model.nodes).map((v) => Number(v.z) || 0));
        const topIds = Object.entries(model.nodes).filter(([, v]) => Math.abs(v.z - zMax) < 1e-6).map(([k]) => k);
        let topSway = 0;
        for (const t of topIds)
          topSway = Math.max(topSway, Math.hypot(u[dofPer * idx[t]], u[dofPer * idx[t] + 1]));
        const reactions = {};
        for (const fid of model.feet) {
          reactions[fid] = {
            FX: round(R[dofPer * idx[fid] + 0], 4),
            FY: round(R[dofPer * idx[fid] + 1], 4),
            FZ: round(R[dofPer * idx[fid] + 2], 4)
          };
        }
        const fzs = Object.values(reactions).map((v) => v.FZ);
        const maxAbsStress = Math.max(0, ...memberForces.map((m) => Math.abs(m.stress_MPa)));
        const maxCompN = Math.min(0, ...memberForces.map((m) => m.N_N));
        const node_u = {};
        for (const nid of ids) {
          const b = dofPer * idx[nid];
          const ux = u[b], uy = u[b + 1], uz = u[b + 2];
          node_u[nid] = {
            ux: round(ux, 5),
            uy: round(uy, 5),
            uz: round(uz, 5),
            mag: round(Math.hypot(ux, uy, uz), 5)
          };
        }
        return {
          model_kind: kind,
          node_u,
          max_abs_stress_MPa: round(maxAbsStress, 4),
          max_compression_N: round(maxCompN, 4),
          min_foot_FZ_N: round(Math.min(...fzs), 4),
          max_foot_FZ_N: round(Math.max(...fzs), 4),
          hang_deflection_mm: hangDisp,
          max_hang_deflection_mm: round(Math.max(0, ...Object.values(hangDisp).map(Math.abs)), 5),
          top_sway_mm: round(topSway, 5),
          reactions,
          member_forces: memberForces
        };
      }
      function solveTruss(model, params, mat) {
        if (mat.E_GPa == null) return { error: "material.E_GPa 未声明，无法实算（数值零内置：材料特性须由输入驱动）" };
        const ids = Object.keys(model.nodes);
        const idx = {};
        ids.forEach((nid, i) => idx[nid] = i);
        const ndof = 3 * ids.length;
        const K = L.zeros(ndof, ndof);
        const E = Number(mat.E_GPa) * 1e3;
        const propsCache = {};
        const propsFor = (sid) => propsCache[sid] || (propsCache[sid] = sectionProps(sid, E));
        const elem = [];
        for (const b of model.bars) {
          const pr = propsFor(b.section_id);
          const EA = pr.E * pr.A;
          const { k, len, c } = trussElement(model.nodes[b.n1], model.nodes[b.n2], EA);
          const dofs = [
            3 * idx[b.n1],
            3 * idx[b.n1] + 1,
            3 * idx[b.n1] + 2,
            3 * idx[b.n2],
            3 * idx[b.n2] + 1,
            3 * idx[b.n2] + 2
          ];
          for (let a = 0; a < 6; a++) for (let bb = 0; bb < 6; bb++) K[dofs[a]][dofs[bb]] += k[a][bb];
          elem.push({ b, dofs, len, c, EA, A: pr.A });
        }
        const F = buildLoadVector(model, 3, idx, params, ndof);
        const fixed = /* @__PURE__ */ new Set();
        for (const fid of model.feet) for (let i = 0; i < 3; i++) fixed.add(3 * idx[fid] + i);
        const free = [];
        for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
        const Kff = L.submatrix(K, free, free);
        const reg = L.trace(Kff) / free.length * 1e-12;
        for (let i = 0; i < free.length; i++) Kff[i][i] += reg;
        const uf = L.solve(Kff, Array.from(F).filter((_, d) => free.includes(d)));
        const u = new Float64Array(ndof);
        free.forEach((d, i) => u[d] = uf[i]);
        const R = new Float64Array(ndof);
        for (let i = 0; i < ndof; i++) {
          let s = 0;
          for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
          R[i] = s - F[i];
        }
        const memberForces = elem.map((e) => {
          const u1 = [u[e.dofs[0]], u[e.dofs[1]], u[e.dofs[2]]];
          const u2 = [u[e.dofs[3]], u[e.dofs[4]], u[e.dofs[5]]];
          const du = [u2[0] - u1[0], u2[1] - u1[1], u2[2] - u1[2]];
          const N = e.EA / e.len * L.dot(e.c, du);
          return {
            id: e.b.id,
            group: e.b.group,
            N_N: round(N, 4),
            stress_MPa: round(N / e.A, 4),
            L_mm: round(e.len, 3)
          };
        });
        return assembleResponse(model, ids, idx, u, R, memberForces, "space_truss");
      }
      function solveFrame(model, params, mat) {
        if (mat.E_GPa == null) return { error: "material.E_GPa 未声明，无法实算（数值零内置：材料特性须由输入驱动）" };
        const ids = Object.keys(model.nodes);
        const idx = {};
        ids.forEach((nid, i) => idx[nid] = i);
        const ndof = 6 * ids.length;
        const K = L.zeros(ndof, ndof);
        const E = Number(mat.E_GPa) * 1e3;
        const propsCache = {};
        const propsFor = (sid) => propsCache[sid] || (propsCache[sid] = sectionProps(sid, E));
        const elem = [];
        for (const b of model.bars) {
          const pr = propsFor(b.section_id);
          const { kg } = frameElement(model.nodes[b.n1], model.nodes[b.n2], pr);
          const ordered = [...Array(6).keys()].map((i) => 6 * idx[b.n1] + i).concat([...Array(6).keys()].map((i) => 6 * idx[b.n2] + i));
          for (let a = 0; a < 12; a++) for (let bb = 0; bb < 12; bb++) K[ordered[a]][ordered[bb]] += kg[a][bb];
          elem.push({ b, dofs: ordered, pr });
        }
        const F = buildLoadVector(model, 6, idx, params, ndof);
        const fixed = /* @__PURE__ */ new Set();
        for (const fid of model.feet) for (let i = 0; i < 6; i++) fixed.add(6 * idx[fid] + i);
        const free = [];
        for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
        const Kff = L.submatrix(K, free, free);
        const reg = L.trace(Kff) / free.length * 1e-12;
        for (let i = 0; i < free.length; i++) Kff[i][i] += reg;
        const freeSet = new Set(free);
        const Ffree = Array.from(F).filter((_, d) => freeSet.has(d));
        const uf = L.solve(Kff, Ffree);
        const u = new Float64Array(ndof);
        free.forEach((d, i) => u[d] = uf[i]);
        const R = new Float64Array(ndof);
        for (let i = 0; i < ndof; i++) {
          let s = 0;
          for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
          R[i] = s - F[i];
        }
        const memberForces = [];
        for (const e of elem) {
          const { kloc, T, len } = frameElement(model.nodes[e.b.n1], model.nodes[e.b.n2], e.pr);
          const ue = e.dofs.map((d) => u[d]);
          const Tue = L.zeros(12, 1);
          for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) Tue[i][0] += T[i][j] * ue[j];
          const fl = L.zeros(12, 1);
          for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) fl[i][0] += kloc[i][j] * Tue[j][0];
          const N = fl[0][0];
          const Mmax = Math.max(Math.abs(fl[4][0]), Math.abs(fl[5][0]), Math.abs(fl[10][0]), Math.abs(fl[11][0]));
          const cHalf = e.pr.b / 2;
          const stress = Math.abs(N) / e.pr.A + Mmax * cHalf / e.pr.I;
          memberForces.push({
            id: e.b.id,
            group: e.b.group,
            N_N: round(N, 4),
            stress_MPa: round(stress, 4),
            L_mm: round(len, 3)
          });
        }
        return assembleResponse(model, ids, idx, u, R, memberForces, "space_frame");
      }
      module.exports = { solveTruss, solveFrame, frameElement, trussElement };
    }
  });

  // ../../tower_app/server/core/terms.js
  var require_terms = __commonJS({
    "../../tower_app/server/core/terms.js"(exports, module) {
      "use strict";
      var PRODUCT = {
        name: "\u8F93\u7535\u5854\u7ED3\u6784\u8F85\u52A9\u8BBE\u8BA1\u9A8C\u8BC1\u53F0",
        short: "\u8F93\u7535\u5854\u8BBE\u8BA1\u9A8C\u8BC1\u53F0",
        purpose: "\u9762\u5411\u7AF9\u8D28\u8F93\u7535\u5854\u65B9\u6848\u7684\u7ED3\u6784\u9A8C\u7B97\u4E0E\u5F62\u5F0F\u6821\u6838\uFF0C\u8F93\u5165\u8BBE\u8BA1\u8D44\u6599\uFF0C\u8F93\u51FA\u53EF\u590D\u6838\u7684\u9A8C\u7B97\u7ED3\u8BBA\u4E0E\u77DB\u76FE\u6E05\u5355\u3002",
        scope: [
          "\u7ED3\u6784\u5F62\u5F0F\uFF1A\u67F1\u8EAB\u56DB\u68F1\u53F0\u3001\u6A2A\u62C5\u56DB\u68F1\u9525",
          "\u9A8C\u7B97\u5185\u5BB9\uFF1A\u8F74\u529B/\u5E94\u529B\u3001\u538B\u6746\u6574\u4F53\u7A33\u5B9A\u3001\u67F1\u811A\u951A\u56FA\u3001\u6A2A\u62C5\u6320\u5EA6\u3001\u6574\u4F53\u503E\u8986\u3001\u80F6\u63A5\u8282\u70B9",
          "\u8377\u8F7D\uFF1A\u4E09\u7EA7\u9759\u8F7D\u6302\u70B9\u52A0\u8F7D\uFF08\u4E00\u7EA74kg\u3001\u4E8C\u7EA76kg\u3001\u4E09\u7EA712kg\uFF09"
        ],
        non_scope: [
          "\u975E\u901A\u7528\u6746\u7CFB\u6709\u9650\u5143\u5E73\u53F0\uFF1A\u4E0D\u63A5\u53D7\u4E0E\u8F93\u7535\u5854\u65E0\u5173\u7684\u7ED3\u6784\uFF08\u6881\u3001\u677F\u3001\u6865\u6881\u3001\u6846\u67B6\uFF09",
          "\u975E\u65BD\u5DE5\u56FE\u8BBE\u8BA1\uFF1A\u4E0D\u542B\u57FA\u7840\u3001\u5730\u57FA\u3001\u98CE\u8377\u8F7D\u4E0E\u5730\u8C8C\u7CFB\u6570",
          '\u975E\u6750\u6599\u8BD5\u9A8C\u66FF\u4EE3\uFF1A\u6750\u6599/\u8282\u70B9\u53C2\u6570\u672A\u7ECF\u5B9E\u7269\u6D4B\u8BD5\u65F6\u4EE5"\u53C2\u8003\u503C"\u6807\u6CE8\uFF0C\u4E0D\u51FA\u8BBE\u8BA1\u503C'
        ]
      };
      var TERMS = {
        taper_ratio: { term: "\u5854\u8EAB\u6536\u5206\u6BD4\u4F8B", def: "\u5355\u4F4D\u9AD8\u5EA6\u4E0A\u5854\u8EAB\u534A\u5BBD\u7684\u7F29\u51CF\u91CF\uFF0Ca(z)=100\u2212taper\xB7z\uFF08mm\uFF09\u3002", source: "markdown_10 \u5750\u6807\u516C\u5F0F" },
        arm_overhang_mm: { term: "\u6A2A\u62C5\u60AC\u6311\u957F\u5EA6", def: "\u6A2A\u62C5\u6839\u90E8\uFF08\u5854\u8EAB\u89D2\u70B9\uFF09\u81F3\u6302\u70B9\u7684\u6C34\u5E73\u5916\u4F38\u8DDD\u79BB\u3002", source: "markdown_2 \u5757E \u8BBE\u8BA1\u53D8\u91CF" },
        arm_height_mm: { term: "\u6A2A\u62C5\u9AD8\u5EA6", def: "\u6A2A\u62C5\u56DB\u68F1\u9525\u7684\u7AD6\u5411\u9AD8\u5EA6\u3002", source: "markdown_2 \u5757E \u8BBE\u8BA1\u53D8\u91CF" },
        section_id: { term: "\u6746\u4EF6\u622A\u9762\u89C4\u683C", def: "\u7AF9\u6746 2\xD72 / 3\xD73 / 6\xD71 mm\uFF0C\u6216\u7AF9\u76AE\u5355\u5C42/\u53CC\u5C42\u3002", source: "word_19 \u6750\u6599\u89C4\u683C" },
        screw_count: { term: "\u67F1\u811A\u81EA\u653B\u87BA\u9489\u6570", def: "\u5E95\u677F\u951A\u56FA\u7528\u81EA\u653B\u87BA\u9489\u6570\u91CF\uFF0C\u22648 \u9897\uFF0C\u6BCF\u9897\u8BA1 1g\uFF0C\u76F4\u5F84 4mm\u3002", source: "word_19 / word_4" },
        root_opening: { term: "\u5854\u8EAB\u6839\u5F00", def: "\u5854\u811A\u6C34\u5E73\u5BF9\u8FB9\u8DDD\u79BB\uFF0C\u8D5B\u9898\u9501\u5B9A 200\xD7200mm\u3002", source: "word_19 \u8D5B\u9898\u5305\u7EDC" },
        top_width: { term: "\u5854\u9876\u5BBD\u5EA6", def: "\u5854\u9876\u6C34\u5E73\u5BF9\u8FB9\u8DDD\u79BB\uFF0C\u8D5B\u9898\u9501\u5B9A 50\xD750mm\u3002", source: "word_19 \u8D5B\u9898\u5305\u7EDC" },
        tower_height: { term: "\u5854\u8EAB\u9AD8\u5EA6", def: "\u5854\u811A\u81F3\u5854\u9876\u7684\u7AD6\u5411\u9AD8\u5EA6\uFF0C\u8D5B\u9898\u9501\u5B9A 600mm\u3002", source: "word_19 \u8D5B\u9898\u5305\u7EDC" },
        arm_bottom: { term: "\u6A2A\u62C5\u5E95\u9AD8", def: "\u6A2A\u62C5\u4E0B\u7F18\u8DDD\u5854\u811A\u7684\u9AD8\u5EA6\uFF0C\u8D5B\u9898\u9501\u5B9A 400mm\u3002", source: "word_19 \u8D5B\u9898\u5305\u7EDC" },
        hang_points: { term: "\u6302\u70B9", def: "\u5BFC\u7EBF\u60AC\u6302\u8282\u70B9\uFF0C\u987B\u843D\u5728\u6746\u4EF6\u8282\u70B9\u4E0A\uFF0C\u7AEF\u90E8\u8BBE\u4E09\u6746\u4EA4\u6C47\u4E09\u89D2\u9525\u52A0\u5F3A\u3002", source: "markdown_10" },
        hang_center_distance: { term: "\u6302\u70B9\u4E2D\u5FC3\u8DDD", def: "\u4E24\u6302\u70B9\u6C34\u5E73\u4E2D\u5FC3\u8DDD\uFF0C\u8D5B\u9898\u9501\u5B9A 500\xB110mm\u3002", source: "word_19 \u8D5B\u9898\u5305\u7EDC" },
        slenderness: { term: "\u957F\u7EC6\u6BD4", def: "\u538B\u6746\u8BA1\u7B97\u957F\u5EA6\u4E0E\u622A\u9762\u56DE\u8F6C\u534A\u5F84\u4E4B\u6BD4\uFF0C\u662F\u6574\u4F53\u7A33\u5B9A\u7684\u63A7\u5236\u53C2\u6570\u3002", source: "markdown_2 \u5757D / word_4" },
        euler: { term: "\u6B27\u62C9\u4E34\u754C\u529B", def: "\u7406\u60F3\u8F74\u5FC3\u538B\u6746\u5F39\u6027\u5931\u7A33\u4E34\u754C\u8377\u8F7D\uFF0CN_cr=\u03C0\xB2EI/(\u03BCL)\xB2\u3002", source: "\u7ED3\u6784\u7A33\u5B9A\u57FA\u672C\u516C\u5F0F" },
        deflection_limit: { term: "\u6320\u5EA6\u9650\u503C", def: "\u53D8\u5F62\u9A8C\u7B97\u7684\u63A7\u5236\u503C\uFF0C\u6309\u8DE8\u5EA6\u6BD4 L/400\u3001L/250\u3001L/200 \u5206\u7EA7\u3002", source: "word_15 3.4.1 / word_4" },
        stress_ratio: { term: "\u5F3A\u5EA6\u5229\u7528\u7387", def: "\u6784\u4EF6\u8BA1\u7B97\u5E94\u529B\u4E0E\u6750\u6599\u8BBE\u8BA1\u5F3A\u5EA6\u7684\u6BD4\u503C\uFF0C\u22641.0 \u4E3A\u6EE1\u8DB3\u3002", source: "word_4 \u8868\u56DB" },
        load_combo: { term: "\u8377\u8F7D\u7EC4\u5408", def: "\u6052\u8F7D\u4E0E\u6D3B\u8F7D\u6309\u5206\u9879\u7CFB\u6570\u7EC4\u5408\uFF0C\u5F3A\u5EA6\u9A8C\u7B97 1.2\u6052+1.4\u6D3B\uFF0C\u53D8\u5F62\u9A8C\u7B97 1.0\u6052+1.0\u6D3B\u3002", source: "MACA strategy.json \u84B8\u998F\u53E3\u5F84" },
        reference_value: { term: "\u6750\u6599\u53C2\u8003\u503C", def: "\u53D6\u81EA\u8D44\u6599\u6216\u89C4\u8303\u7684\u6750\u6599\u6027\u80FD\u503C\uFF0C\u672A\u7ECF\u672C\u9879\u76EE\u5B9E\u7269\u6D4B\u8BD5\uFF0C\u4E0D\u5F97\u76F4\u63A5\u4F5C\u8BBE\u8BA1\u503C\u3002", source: "word_4 \u9644\u4E00" },
        design_value: { term: "\u6750\u6599\u8BBE\u8BA1\u503C", def: "\u7531\u6750\u6599\u8BD5\u9A8C\u6807\u51C6\u503C\u9664\u4EE5\u5206\u9879\u7CFB\u6570\u5F97\u5230\uFF0C\u9700\u5B8C\u6210\u6750\u6599\u7EA7\u8BD5\u9A8C\u540E\u65B9\u53EF\u7ED9\u51FA\u3002", source: "word_4 \u9644\u4E00" },
        ptl: { term: "\u6807\u51C6\u503C\uFF08PTL\uFF09", def: "75% \u7F6E\u4FE1\u5EA6\u4E0B\u7684\u6027\u80FD\u4E0B\u5206\u4F4D\u503C\uFF0C\u987B\u6309 \u226530 \u8BD5\u6837\u7EDF\u8BA1\u5F97\u5230\u3002", source: "word_4 \u9644\u4E00" },
        node_stiffness: { term: "\u8282\u70B9\u521A\u5EA6", def: "\u80F6\u63A5/\u87BA\u9489\u8FDE\u63A5\u8282\u70B9\u7684\u8F6C\u52A8\u7EA6\u675F\u80FD\u529B\uFF0C\u5F71\u54CD\u6746\u7CFB\u8BA1\u7B97\u6A21\u578B\u9009\u53D6\uFF08\u94F0\u63A5\u6841\u67B6/\u521A\u63A5\u521A\u67B6\uFF09\u3002", source: "word_4 \u9644\u4E00 / markdown_10" },
        overturned_fs: { term: "\u6297\u503E\u8986\u5B89\u5168\u7CFB\u6570", def: "\u6297\u503E\u8986\u529B\u77E9\u4E0E\u503E\u8986\u529B\u77E9\u4E4B\u6BD4\uFF0C\u53CD\u6620\u6574\u4F53\u7A33\u5B9A\u50A8\u5907\u3002", source: "\u5EFA\u6A21\u5047\u5B9A\uFF0C\u5F85\u6807\u5B9A" },
        uplift: { term: "\u67F1\u811A\u6297\u62D4", def: "\u67F1\u811A\u5728\u6C34\u5E73\u8377\u8F7D\u4E0B\u62B5\u6297\u62D4\u8D77\u7684\u80FD\u529B\uFF0C\u7531\u81EA\u653B\u87BA\u9489\u951A\u56FA\u63D0\u4F9B\u3002", source: "word_4 / word_19" }
      };
      var CRITERIA_LABELS = {
        "C-1": { name: "\u67F1\u811A\u951A\u56FA\u6297\u62D4", mechanism: "\u6C34\u5E73\u8377\u8F7D\u5728\u67F1\u811A\u4EA7\u751F\u4E0A\u62D4\u529B\uFF0C\u8D85\u8FC7\u81EA\u653B\u87BA\u9489\u951A\u56FA\u627F\u8F7D\u529B\u5219\u67F1\u811A\u8131\u5F00\uFF0C\u7ED3\u6784\u5931\u6548\u3002" },
        "C-2": { name: "\u6746\u4EF6\u5F3A\u5EA6", mechanism: "\u6746\u4EF6\u8F74\u5411\u5E94\u529B\u8D85\u8FC7\u6750\u6599\u987A\u7EB9\u6297\u62C9/\u6297\u538B\u8BBE\u8BA1\u5F3A\u5EA6\uFF0C\u53D1\u751F\u5F3A\u5EA6\u7834\u574F\u3002\u7AF9\u7ED3\u6784\u901A\u5E38\u7531\u521A\u5EA6\u4E0E\u7A33\u5B9A\u63A7\u5236\uFF0C\u6B64\u9879\u591A\u4E3A\u50A8\u5907\u6821\u6838\u3002" },
        "C-3": { name: "\u538B\u6746\u6574\u4F53\u7A33\u5B9A", mechanism: "\u53D7\u538B\u6746\u957F\u7EC6\u6BD4\u8FC7\u5927\u65F6\uFF0C\u5728\u8FDC\u4F4E\u4E8E\u5F3A\u5EA6\u6781\u9650\u7684\u5E94\u529B\u4E0B\u53D1\u751F\u5F39\u6027\u5C48\u66F2\u3002\u8584\u7AF9\u6761\u6297\u538B\u7A33\u5B9A\u627F\u8F7D\u529B\u5DEE\uFF0C\u662F\u672C\u7ED3\u6784\u63A7\u5236\u6027\u5931\u6548\u6A21\u5F0F\u3002" },
        "C-4": { name: "\u6574\u4F53\u6297\u503E\u8986", mechanism: "\u4E0D\u5BF9\u79F0\u8377\u8F7D\u4EA7\u751F\u503E\u8986\u529B\u77E9\uFF0C\u6297\u503E\u8986\u5B89\u5168\u7CFB\u6570\u4E0D\u8DB3\u5219\u6574\u4F53\u503E\u8986\u3002\u4E8C\u7EA76kg\u4E0D\u5BF9\u79F0\u52A0\u8F7D\u4E3A\u63A7\u5236\u5DE5\u51B5\u3002" },
        "C-5": { name: "\u6A2A\u62C5\u6320\u5EA6", mechanism: "\u6302\u70B9\u52A0\u8F7D\u540E\u6A2A\u62C5\u60AC\u81C2\u7AEF\u7AD6\u5411\u4F4D\u79FB\u8D85\u9650\uFF0C\u5F71\u54CD\u5BFC\u7EBF\u95F4\u8DDD\u4E0E\u53D7\u529B\u3002\u6309 L/250 \u53D8\u5F62\u9650\u503C\u6821\u6838\u3002" },
        "C-6": { name: "\u80F6\u63A5\u8282\u70B9\u627F\u8F7D\u529B", mechanism: "\u6A2A\u62C5\u4E0E\u67F1\u8EAB\u8FDE\u63A5\u4F9D\u8D56\u80F6\u63A5\uFF0C\u80F6\u7F1D\u526A\u5E94\u529B\u8D85\u8FC7\u6297\u526A\u5F3A\u5EA6\u5219\u8282\u70B9\u5931\u6548\u3002" }
      };
      var BANNED_REPLACEMENTS = {
        "\u6A21\u62DF": "\u9A8C\u7B97",
        "\u6F14\u793A": "\u9A8C\u7B97",
        "\u793A\u610F": "\u5DE5\u7A0B\u56FE",
        "\u770B\u8D77\u6765": "\u8BA1\u7B97\u8868\u660E",
        "\u4FDD\u5B88\u4F30\u8BA1": "\u6309\u53C2\u8003\u503C\u53D6\u7528",
        "\u515C\u5E95": "\u5185\u7F6E\u57FA\u7EBF\uFF08\u672A\u5B9E\u6D4B\uFF09",
        "\u5360\u4F4D": "\u672A\u914D\u7F6E",
        "\u5047\u6570\u636E": "\u672A\u53D6\u5F97\u5B9E\u6D4B\u503C",
        "\u6837\u4F8B": "\u7B97\u4F8B",
        "\u9759\u6001": "\u9884\u8BA1\u7B97"
      };
      module.exports = { PRODUCT, TERMS, CRITERIA_LABELS, BANNED_REPLACEMENTS };
    }
  });

  // ../../tower_app/server/core/criteria.js
  var require_criteria = __commonJS({
    "../../tower_app/server/core/criteria.js"(exports, module) {
      "use strict";
      var { CRITERIA_DEFS, ASSUMPTIONS, SECTIONS, FIXED_ENVELOPE, MATERIAL_REFERENCE } = require_schema();
      function round(x, n = 4) {
        const p = 10 ** n;
        return Math.round(x * p) / p;
      }
      // 冻结阈值组（每赛季/冻结批次生成一次）。design_factor 为自设分项系数
      const DESIGN_FACTORS = {
        gamma_m: 1.5,            // 材料分项系数（自设，无实测折减依据）
        euler_mu: 1.0,           // Euler 计算长度系数（两端铰支，桁架/铰接假定）
        fs_overturn_req: 1.5,    // 抗倾覆安全系数要求
        deflection_ratio_den: 250, // L/250 的分母
      };
      /* 稳定系数 φ（λn → φ，Perry-Robertson 型，α 系数由外部曲线库给出）
       * λn ≤ 0.215：φ = 1 − α1·λn²；λn > 0.215：φ = (1/(2λn²))[(α2+α3λn+λn²) − √((...)²−4λn²)]；0≤φ≤1 */
      function phiFromCurve(ln, a) {
        if (!Number.isFinite(ln) || ln <= 0 || !a) return null;
        let phi;
        if (ln <= 0.215) {
          phi = 1 - a.a1 * ln * ln;
        } else {
          const t = a.a2 + a.a3 * ln + ln * ln;
          const disc = t * t - 4 * ln * ln;
          if (disc < 0) return null;
          phi = (t - Math.sqrt(disc)) / (2 * ln * ln);
        }
        if (!Number.isFinite(phi)) return null;
        return Math.max(0, Math.min(1, phi));
      }
      /* 稳定系数 φ（λc 法，木结构/竹材）：λc=π√(E/f_k)
       * λ ≤ λc：φ = 1 − (1/3)(λ/λc)⁴；λ > λc：φ = (λc/λ)²[1 − (1/3)(λc/λ)⁴]；0≤φ≤1 */
      function phiFromLambdaC(lam, lambdaC) {
        if (!Number.isFinite(lam) || lam <= 0 || !Number.isFinite(lambdaC) || lambdaC <= 0) return null;
        let phi;
        if (lam <= lambdaC) {
          const t = lam / lambdaC;
          phi = 1 - (1 / 3) * Math.pow(t, 4);
        } else {
          const r = lambdaC / lam;
          phi = r * r * (1 - (1 / 3) * Math.pow(r, 4));
        }
        if (!Number.isFinite(phi)) return null;
        return Math.max(0, Math.min(1, phi));
      }
      function evaluateCriteria(model, resp, params, mat, criteriaConfig) {
        const cfg = criteriaConfig || {};
        // 数值零内置（2026-12-01）：判规数值全部由传入驱动（mat = 材料表、cfg = 约束/参数声明）
        // MATERIAL_REFERENCE / ASSUMPTIONS 不再作兜底；缺失 → ratio=null + undecidable（§16.3 三态）
        // --- 材料特性（L1 驱动） ---
        const tensile_ref = mat.tensile_MPa != null ? Number(mat.tensile_MPa) : null;
        const compressive_ref = mat.compressive_MPa != null ? Number(mat.compressive_MPa) : null;
        const E_GPa_ref = mat.E_GPa != null ? Number(mat.E_GPa) : null;
        const E = E_GPa_ref != null ? E_GPa_ref * 1e3 : null; // MPa (N/mm²)
        // 材料取值口径（2026-12-01）：
        //   material.value_kind = "design"（设计值）→ 直接使用；
        //   其它（标准值/参考值/未声明）→ 需抗力分项系数 γ_R（cfg.gamma_R，兼容旧名 gamma_m），未声明则不可判定。
        const valueKind = mat.value_kind || 'reference';
        const gamma_R = cfg.gamma_R != null ? Number(cfg.gamma_R)
          : cfg.gamma_m != null ? Number(cfg.gamma_m) : null;
        const isDesign = valueKind === 'design';
        const tensile_design = tensile_ref == null ? null
          : (isDesign ? tensile_ref : (gamma_R ? tensile_ref / gamma_R : null));
        const compressive_design = compressive_ref == null ? null
          : (isDesign ? compressive_ref : (gamma_R ? compressive_ref / gamma_R : null));

        // --- C-1 柱脚锚固抗拔（螺钉数/单颗抗拔力 = 输入驱动） ---
        const screws_per_foot = parseInt(cfg.screws_per_foot ?? (params.structure?.design_variables?.screw_count || 0), 10);
        const pullout_per_screw = cfg.screw_pullout_N != null ? Number(cfg.screw_pullout_N) : null;
        const cap_per_foot = (pullout_per_screw != null) ? screws_per_foot * pullout_per_screw : 0;
        // uplift 取各角点反力中最负（最上拔）的那个：max(0, -min_foot_FZ)
        const uplift_N = Math.max(0, -resp.min_foot_FZ_N);
        const c1_ratio = (pullout_per_screw == null) ? null
          : cap_per_foot > 0 ? uplift_N / cap_per_foot : (uplift_N > 0 ? 1.0 : 0.0);

        // --- C-2 杆件强度（抗压/抗拉）——已除以 gamma_m；材料特性缺失 → 不可判定 ---
        const sig_max = resp.max_abs_stress_MPa ?? 0;
        const c2_ratio = (tensile_design == null && compressive_design == null) ? null : Math.max(
          tensile_design ? sig_max / tensile_design : 0,
          compressive_design ? sig_max / compressive_design : 0
        );

        // --- C-3 压杆稳定（双控 · 2026-12-01 重做） ---
        // 1) 稳定项：σ / (φ·σ_cr)；φ 未声明 → 退化为纯 Euler（上界·偏不安全侧），结果标 upper_bound
        // 2) 屈服封顶：σ / f_cd；f_cd 由材料设计值驱动（防止短柱被 Euler 判成"很安全"）
        // 3) 构造长细比（可选）：λ 超过声明的容许长细比 → 参与取最不利（不默认 150）
        // 判据值 = 三者取大；E、f_cd、φ 全缺 → 不可判定
        const mu = cfg.euler_mu != null ? Number(cfg.euler_mu) : 1.0;   // 计算长度系数（方法参数，可声明）
        const phiImp = cfg.phi_imperfection != null ? Number(cfg.phi_imperfection) : null; // 缺陷/稳定系数，未给=纯 Euler 上界
        const slenderLimit = cfg.slenderness_limit != null ? Number(cfg.slenderness_limit) : null; // 容许长细比（按构件类别取值）
        // 稳定曲线（2026-12-01）：cfg.stability = { system, curve, alpha:{a1,a2,a3}, source }，由上层按赛题选择
        const stabCfg = (cfg.stability && typeof cfg.stability === "object") ? cfg.stability : null;
        const stabAlpha = (stabCfg && stabCfg.alpha &&
          [stabCfg.alpha.a1, stabCfg.alpha.a2, stabCfg.alpha.a3].every((v) => Number.isFinite(Number(v))))
          ? { a1: Number(stabCfg.alpha.a1), a2: Number(stabCfg.alpha.a2), a3: Number(stabCfg.alpha.a3) } : null;
        const stabMethod = (stabCfg && stabCfg.method === "lambda_c")
          ? ("lambda_c:" + (stabCfg.system || "custom"))
          : stabAlpha ? ("curve:" + (stabCfg.system || "custom") + (stabCfg.curve ? ":" + stabCfg.curve : ""))
            : (phiImp != null ? "phi_imperfection" : "euler_upper_bound");
        let c3_ratio = null, c3_bar = null, c3_n = 0;
        if (Array.isArray(model.bars) && model.bars.length) {
          // resp.member_forces: 每杆的轴力、或单独提供 compressive_N
          const memberForces = resp.member_forces || [];
          // 符号约定：frame（本台 formula 路径）拉负压正；truss（surrogate）拉正压负。
          // C-3 只校核压杆：受拉杆不会发生 Euler 屈曲，套 σ_cr 会得出假失稳。
          const compressPositive = resp.model_kind !== "space_truss";
          for (let i = 0; i < model.bars.length; i++) {
            const b = model.bars[i];
            const sec = SECTIONS[b.section_id] || SECTIONS["2x2"];
            const L = Number(b.L_mm || b.L || 0);
            if (L <= 0) continue;
            const f = memberForces[i];
            const Nsigned = f ? Number(f.N_N || 0) : 0;
            const isCompression = compressPositive ? Nsigned > 0 : Nsigned < 0;
            if (!isCompression) continue;
            const N_N = Math.abs(Nsigned);
            const sigma_dem = sec.A_mm2 > 0 ? N_N / sec.A_mm2 : null;
            if (sigma_dem == null) { c3_n++; continue; }
            const r = Math.sqrt(sec.I_min_mm4 / sec.A_mm2); // 回转半径
            const lam = (E != null && r > 0) ? (mu * L) / r : null;

            let sigma_cr = null, capStab = null, rStab = null, phi = null, lambdaN = null, lambdaC = null;
            if (lam != null && Number.isFinite(lam) && lam > 0) {
              sigma_cr = Math.PI * Math.PI * E / (lam * lam);   // Euler 临界应力 MPa
              if (stabCfg && stabCfg.method === "lambda_c" && compressive_ref != null && compressive_design != null) {
                // λc 法（木结构/竹材）：φ=φ(λ/λc)，R = σ/(φ·f_cd)
                lambdaC = Math.PI * Math.sqrt(E / compressive_ref);
                phi = phiFromLambdaC(lam, lambdaC);
                lambdaN = lambdaC > 0 ? lam / lambdaC : null;
                capStab = phi != null ? phi * compressive_design : null;
                rStab = (capStab != null && capStab > 0) ? sigma_dem / capStab : null;
              } else if (stabAlpha && compressive_ref != null && compressive_design != null) {
                // 曲线法：λn=(λ/π)√(f_k/E)，φ 由 α 曲线定，R = σ/(φ·f_cd)
                lambdaN = (lam / Math.PI) * Math.sqrt(compressive_ref / E);
                phi = phiFromCurve(lambdaN, stabAlpha);
                capStab = phi != null ? phi * compressive_design : null;
                rStab = (capStab != null && capStab > 0) ? sigma_dem / capStab : null;
              } else {
                // 回落：φ_imp·σ_cr（未给 φ_imp 则为纯 Euler 上界）
                capStab = phiImp != null ? phiImp * sigma_cr : sigma_cr;
                rStab = capStab > 0 ? sigma_dem / capStab : null;
              }
            }
            const rYield = compressive_design != null ? sigma_dem / compressive_design : null;
            const rSlender = (slenderLimit != null && lam != null && lam > slenderLimit) ? lam / slenderLimit : null;

            const parts = [rStab, rYield, rSlender].filter((v) => v != null && Number.isFinite(v));
            c3_n++;
            if (!parts.length) continue;
            const ratio_i = Math.max(...parts);
            if (c3_ratio == null || ratio_i > c3_ratio) {
              c3_ratio = ratio_i;
              c3_bar = {
                id: b.id, L_mm: L, section_id: b.section_id, I_min: sec.I_min_mm4, A: sec.A_mm2,
                lambda: lam, sigma_cr_MPa: sigma_cr, N_N, stress_MPa: sigma_dem,
                r_stability: rStab, r_yield: rYield, r_slenderness: rSlender,
                phi: phi, lambda_n: lambdaN, lambda_c: lambdaC,
                governing: rYield != null && rYield >= (rStab || 0) && rYield >= (rSlender || 0) ? 'yield'
                  : (rSlender != null && rSlender >= (rStab || 0)) ? 'slenderness' : 'stability',
              };
            }
          }
        }

        // --- C-4 整体抗倾覆（安全系数需求 = 输入驱动；无需求声明 → 不可判定） ---
        // 本项目竖向纯加载水平反力极小，使用上拔力 uplift_N 作为倾覆侧等效力 / 抗倾覆的简化估算
        const FS_req = cfg.overturn_FS_min != null ? Number(cfg.overturn_FS_min) : null;
        // 自重 + 垂载反力 = 所有节点向下的 FZ 合力（响应端输出为 down_N = max_foot_FZ_N）
        const down_N = Math.max(0, resp.max_foot_FZ_N || 0);
        // 把 uplift 当作一侧上拔等效，另一侧压缩等效（抗倾覆剩余）
        // 使用简化比值：uplift / (down - uplift) 再取倒数安全系数
        const fs_actual = (uplift_N < 1e-9 || down_N < uplift_N) ? 99 : down_N / uplift_N;
        const c4_ratio = FS_req == null ? null : (fs_actual > 0 ? FS_req / fs_actual : 0);

        // --- C-5 横担挂点挠度：（2026-12-01）H 取模型实际高度，不再用赛题常量 600 ---
        const zs = Object.values(model.nodes || {}).map((n) => Number(n && n.z) || 0);
        const H_mm = zs.length ? (Math.max(...zs) - Math.min(...zs)) : null;
        const ratioDen = cfg.deflection_ratio_den != null ? Number(cfg.deflection_ratio_den) : null;
        const allowDirect = cfg.deflection_allow_mm != null ? Number(cfg.deflection_allow_mm) : null;
        const delta_allow_mm = allowDirect != null ? allowDirect
          : (ratioDen && H_mm) ? H_mm / ratioDen : null;
        const delta_max_mm = resp.max_hang_deflection_mm ?? 0;
        const c5_ratio = delta_allow_mm == null ? null
          : (delta_allow_mm > 0 ? delta_max_mm / delta_allow_mm : null);

        // --- C-6 胶接节点剪力（胶特性/面积 = 输入驱动；未声明 → 不可判定） ---
        const glue_tau = cfg.glue_shear_MPa != null ? Number(cfg.glue_shear_MPa) : null;
        const glue_area = cfg.glue_area_mm2 != null ? Number(cfg.glue_area_mm2) : null;
        const glue_cap_N = (glue_tau != null && glue_area != null) ? glue_tau * glue_area : null;
        // demand 取所有杆轴力绝对值最大值（假设胶接面承受轴力传递 + 剪力分量，简化）
        const member_fs = resp.member_forces || [];
        const demand_N = Math.max(0, ...member_fs.map(f => Math.abs(f.N_N || 0)));
        const c6_ratio = glue_cap_N == null ? null : (glue_cap_N > 0 ? demand_N / glue_cap_N : null);

        const ratios = { "C-1": c1_ratio, "C-2": c2_ratio, "C-3": c3_ratio, "C-4": c4_ratio, "C-5": c5_ratio, "C-6": c6_ratio };
        const missing = {
          "C-1": pullout_per_screw == null ? ['screw_pullout_N（单颗抗拔力，L1 或试验值）'] : [],
          "C-2": (tensile_design == null && compressive_design == null)
            ? ['material.tensile_MPa / compressive_MPa' + (isDesign ? '' : ' + 抗力分项系数 gamma_R（或声明 value_kind="design"）')]
            : [],
          "C-3": c3_bar == null
            ? ['material.E_GPa 或 材料抗压设计值 f_cd（至少其一）', '压杆轴力数据']
            : [],
          "C-4": FS_req == null ? ['overturn_FS_min（抗倾覆稳定系数，按规范工况取值）'] : [],
          "C-5": delta_allow_mm == null ? ['deflection_ratio_den 或 deflection_allow_mm（且需模型高度 H）'] : [],
          "C-6": glue_cap_N == null ? ['glue_shear_MPa / glue_area_mm2（胶接参数，L1 或试验值）'] : [],
        };
        const terms = require_terms();
        return CRITERIA_DEFS.map((d) => {
          const r = ratios[d.id];
          const und = r == null;
          const label = terms.CRITERIA_LABELS[d.id] || {};
          const detail = {};
          if (d.id === "C-1") Object.assign(detail, { uplift_N, cap_per_foot, screws_per_foot, pullout_per_screw });
          if (d.id === "C-2") Object.assign(detail, { sig_max, tensile_ref, compressive_ref, tensile_design, compressive_design, gamma_R, value_kind: valueKind });
          if (d.id === "C-3") Object.assign(detail, c3_bar || {}, {
            bars_checked: c3_n, E_MPa: E, mu,
            f_cd_MPa: compressive_design,
            f_k_MPa: compressive_ref,
            phi_imperfection: phiImp,
            slenderness_limit: slenderLimit,
            stability_method: stabMethod,
            stability_alpha: stabAlpha,
            stability_source: stabCfg ? (stabCfg.source || "") : "",
            upper_bound: stabMethod === "euler_upper_bound",   // true = 纯 Euler 上界（未含缺陷/稳定折减），偏不安全侧
          });
          if (d.id === "C-4") Object.assign(detail, { down_N, uplift_N, fs_actual, FS_req });
          if (d.id === "C-5") Object.assign(detail, { H_mm, ratio_den: ratioDen, deflection_allow_mm: allowDirect, delta_allow_mm, delta_max_mm });
          if (d.id === "C-6") Object.assign(detail, { glue_tau, glue_area, glue_cap_N, demand_N });
          return {
            id: d.id,
            name: label.name || d.name,
            mechanism: label.mechanism || "",
            source_kind: d.source_kind,
            threshold: d.threshold,
            formula: d.formula,
            inputs: d.inputs,
            pass: und ? null : r <= 1,
            undecidable: und ? true : undefined,
            missing_inputs: und ? missing[d.id] : undefined,
            margin: Number.isFinite(r) ? round(Math.max(0, 1 - r)) : null,
            ratio: Number.isFinite(r) ? round(r) : null,
            ratio_raw: r,
            threshold_source: d.threshold_source,
            inputs_trace: detail,
            threshold_overridden: Object.keys(cfg).length > 0,
          };
        });
      }
      function failureSequence(criteria) {
        return criteria
          .filter(c => c.ratio_raw != null)   // 不可判定（数值未声明）不参与排序
          .sort((a, b) => a.margin - b.margin)
          .map((c) => c.id);
      }
      module.exports = { evaluateCriteria, failureSequence, phiFromCurve, phiFromLambdaC };
    }
  });

  // ../../tower_app/server/core/compare.js
  var require_compare = __commonJS({
    "../../tower_app/server/core/compare.js"(exports, module) {
      "use strict";
      function round(x, n = 5) {
        const p = 10 ** n;
        return Math.round(x * p) / p;
      }
      var DEVIATION_HEADER = [
        "\u90E8\u4F4D",
        "\u91CF",
        "\u7B80\u5316\u6A21\u578B",
        "\u6709\u9650\u5143",
        "\u5B9E\u6D4B",
        "\u76F8\u5BF9\u8BEF\u5DEE",
        "\u8BEF\u5DEE\u5206\u7C7B\uFF08\u5F62\u5F0F/\u6807\u5B9A/\u79BB\u6563\uFF09",
        "\u8BEF\u5DEE\u5B9A\u4F4D\u7ED3\u8BBA",
        "\u662F\u5426\u8FC7\u9608\uFF085%/10%\uFF09"
      ];
      var NOT_MEASURED = "\u7269\u7406\u5B9E\u9A8C\u5C42\u672A\u6267\u884C";
      function locate(part, rel) {
        if (rel <= 0.05) return "\u4E24\u7EF4\u5EA6\u4E00\u81F4\uFF0C\u8BEF\u5DEE\u5728\u719F\u6089\u5DE5\u51B5 5% \u5185";
        if (part === "\u6302\u70B9\u6320\u5EA6") return "\u7B80\u5316\u6841\u67B6\u5FFD\u7565\u6A2A\u62C5\u5F2F\u66F2\u4E0E\u8FDE\u63A5\u521A\u5EA6\uFF0C\u6320\u5EA6\u504F\u5C0F\uFF1B\u56DE\u67E5\u8FDE\u63A5\u521A\u5EA6\u4E0E\u4E8C\u9636\u6548\u5E94";
        if (part === "\u6746\u4EF6\u5E94\u529B") return "\u521A\u67B6\u542B\u5F2F\u66F2\u5E94\u529B\uFF0C\u7B80\u5316\u6841\u67B6\u4EC5\u8F74\u529B\uFF1B\u5DEE\u5F02\u96C6\u4E2D\u5728\u53D7\u5F2F\u8282\u70B9";
        if (part === "\u67F1\u811A\u53CD\u529B") return "\u4E0A\u62D4\u529B\u5DEE\u5F02\u6E90\u4E8E\u521A\u67B6\u67F1\u811A\u56FA\u7ED3\u5F2F\u77E9\u91CD\u5206\u5E03";
        return "\u4FA7\u79FB\u5DEE\u5F02\u6E90\u4E8E\u526A\u5207\u53D8\u5F62\u4E0E\u8FDE\u63A5\u521A\u5EA6\u672A\u8BA1\u5165\u7B80\u5316\u6A21\u578B";
      }
      function compareDimensions(respA, respB) {
        const items = [
          ["\u6302\u70B9\u6320\u5EA6", "deflection_mm", respA.max_hang_deflection_mm, respB.max_hang_deflection_mm],
          ["\u6746\u4EF6\u5E94\u529B", "member_stress_MPa", respA.max_abs_stress_MPa, respB.max_abs_stress_MPa],
          ["\u67F1\u811A\u53CD\u529B", "support_reaction_N", Math.abs(respA.min_foot_FZ_N), Math.abs(respB.min_foot_FZ_N)],
          ["\u5854\u9876\u4FA7\u79FB", "top_sway_mm", respA.top_sway_mm, respB.top_sway_mm]
        ];
        const rows = items.map(([part, qty, va, vb]) => {
          const rel = Math.abs(vb) > 1e-9 ? Math.abs(va - vb) / Math.abs(vb) : Math.abs(va) < 1e-9 ? 0 : 9.9;
          return {
            \u90E8\u4F4D: part,
            \u91CF: qty,
            \u7B80\u5316\u6A21\u578B: round(va),
            \u6709\u9650\u5143: round(vb),
            \u5B9E\u6D4B: "",
            \u76F8\u5BF9\u8BEF\u5DEE: round(rel),
            "\u8BEF\u5DEE\u5206\u7C7B\uFF08\u5F62\u5F0F/\u6807\u5B9A/\u79BB\u6563\uFF09": "\u6A21\u578B\u5F62\u5F0F\uFF08\u8FDE\u63A5\u521A\u5EA6/\u5F2F\u66F2\u81EA\u7531\u5EA6\uFF09",
            \u8BEF\u5DEE\u5B9A\u4F4D\u7ED3\u8BBA: locate(part, rel),
            "\u662F\u5426\u8FC7\u9608\uFF085%/10%\uFF09": rel > 0.1 ? "\u8FC7\u9608" : rel > 0.05 ? "\u8FB9\u7F18" : "\u901A\u8FC7"
          };
        });
        return { rows, max_rel_error: Math.max(0, ...rows.map((r) => r.\u76F8\u5BF9\u8BEF\u5DEE)) };
      }
      function errorBudget(relModelForm, valueKind) {
        const calibration = valueKind === "reference" ? "\u672A\u91CF\u5316\uFF08material.value_kind=reference\uFF0C\u6750\u6599\u672A\u62BD\u6837\u6807\u5B9A\uFF09" : 0.05;
        const discretization = "\u672A\u91CF\u5316\uFF08\u672C\u7248\u672A\u505A\u7F51\u683C\u52A0\u5BC6\u5BF9\u7167\uFF09";
        const numeric = [relModelForm, typeof calibration === "number" ? calibration : 0, 0];
        return {
          error_budget: {
            model_form: round(relModelForm),
            calibration,
            discretization
          },
          max_error: round(Math.max(...numeric))
        };
      }
      module.exports = { DEVIATION_HEADER, NOT_MEASURED, compareDimensions, errorBudget };
    }
  });

  // ../../tower_app/server/core/solve.js
  var require_solve = __commonJS({
    "../../tower_app/server/core/solve.js"(exports, module) {
      "use strict";
      var schema = require_schema();
      var geo = require_geometry();
      var stiff = require_stiffness();
      var crit = require_criteria();
      var cmp = require_compare();
      function round(x, n = 4) {
        const p = 10 ** n;
        return Math.round(x * p) / p;
      }
      function solve(params) {
        const secEnv = applySectionSpec(params);
        if (secEnv && !secEnv.ok) return { error: "截面几何无效：" + secEnv.error, details: [secEnv.error] };
        const errs = schema.validateInput(params);
        if (errs.length) return { error: "\u8F93\u5165\u6821\u9A8C\u5931\u8D25", details: errs };
        const st = params.structure;
        const mat = params.material || {};   // 数值零内置（2026-12-01）：材料特性只来自 L1 传入，不再摊 MATERIAL_REFERENCE
        const solver = params.solver;
        const criteriaCfg = params.criteria_config || {};
        const model = st.preset === "transmission_tower" ? geo.buildTowerModel(st.design_variables, mat) : geo.buildGenericModel(st);
        const respA = stiff.solveTruss(model, params, mat);
        const respB = stiff.solveFrame(model, params, mat);
        if (respA.error) return { error: "求解失败：" + respA.error, details: [respA.error] };   // 材料特性未声明 → 显式不可实算
        const primary = solver === "formula" || solver === "midas" ? respB : respA;
        const criteria = crit.evaluateCriteria(model, primary, params, mat, criteriaCfg);
        const comp = cmp.compareDimensions(respA, respB);
        const eb = cmp.errorBudget(comp.max_rel_error, mat.value_kind);
        const screws = parseInt((st.design_variables || {}).screw_count || criteriaCfg.screw_count || 0, 10);
        const pulloutPer = criteriaCfg.screw_pullout_N != null ? Number(criteriaCfg.screw_pullout_N) : null;   // 数值零内置
        const pullCap = pulloutPer != null ? screws * pulloutPer : null;
        const uplift = Math.max(0, -primary.min_foot_FZ_N);
        const reactions = primary.reactions;
        const foot0 = model.feet[0];
        const responses = {
          deflection_mm: primary.max_hang_deflection_mm,
          member_stress_MPa: primary.max_abs_stress_MPa,
          support_reaction_N: reactions[foot0],
          lift_off_margin: round(pullCap - uplift),
          top_sway_mm: primary.top_sway_mm,
          min_foot_FZ_N: primary.min_foot_FZ_N,
          pullout_capacity_N: pullCap,
          uplift_N: round(uplift)
        };
        return {
          schema_version: schema.SCHEMA_VERSION,
          case_id: params.case_id,
          load_case: params.load_case,
          solver,
          source: params.source || "declared",
          responses,
          criteria,
          error_budget: eb.error_budget,
          max_error: eb.max_error,
          meta: {
            solver,
            source: params.source || "declared",
            dataset_version: schema.DATASET_VERSION,
            baseline_notice: params.source === "builtin_baseline" ? "\u672C\u57FA\u7EBF\u672A\u7ECF\u5B9E\u7269\u538B\u8F7D\u4E0E\u6750\u6599\u8BD5\u9A8C\uFF0C\u4EC5\u4F9B\u6D41\u7A0B\u9884\u89C8\uFF0C\u4E0D\u4F5C\u4E3A\u9A8C\u7B97\u4F9D\u636E\u6216\u590D\u73B0\u8BC1\u636E" : "\u7528\u6237\u58F0\u660E\u53C2\u6570\u9A71\u52A8",
            verified_by: params.verified_by || "",
            model: model.metrics,
            assumptions: "\u5168\u90E8\u5EFA\u6A21\u5047\u5B9A\u89C1 /api/schema \u7684 assumptions\uFF0C\u5747\u5F85\u6807\u5B9A",
            failure_sequence: crit.failureSequence(criteria),
            dimension_compare: comp.rows,
            threshold_overridden: Object.keys(criteriaCfg).length > 0
          },
          _debug: {
            reactions,
            member_forces: primary.member_forces,
            resp_a: stripU(respA),
            resp_b: stripU(respB),
            nodes: model.nodes,
            bars: model.bars,
            hangs: model.hangs,
            feet: model.feet
          }
        };
      }
      function stripU(r) {
        const out = { ...r };
        delete out.u;
        return out;
      }
      // 画布/通用模型统一成字符串 id（构件求解器内部键一致）
      function normalizeStructure(s) {
        if (s.preset === "transmission_tower") return s;
        const nodes2 = s.nodes.map((n) => ({ ...n, id: String(n.id) }));
        const bars2 = s.bars.map((b) => ({ ...b, n1: String(b.n1), n2: String(b.n2) }));
        return {
          ...s,
          nodes: nodes2,
          bars: bars2,
          fixed_nodes: (s.fixed_nodes || []).map(String),
          load_nodes: (s.load_nodes || []).map((ln) => ({ ...ln, id: String(ln.id) }))
        };
      }
      // 用户截面：按几何实算后注册进 SECTIONS 并覆盖全部杆件（同步作用于 /api/solve 与 /api/design/simulate/all）
      function applySectionSpec(params) {
        const spec = params && params.section_spec;
        if (!spec) return null;
        const g = schema.sectionFromSpec(spec);
        if (!g.ok) return g;
        const id = "__user__";
        schema.SECTIONS[id] = {
          b_mm: g.b_mm, h_mm: g.h_mm, t_mm: g.t_mm, d_mm: g.d_mm, w_mm: g.w_mm,
          A_mm2: g.A_mm2, I_min_mm4: g.I_min_mm4, I_max_mm4: g.I_max_mm4,
          family: g.shape, shape: g.shape, label: g.label,
          source_kind: "user_input", source: "用户输入截面几何：" + g.formula
        };
        const st = params.structure;
        if (st && Array.isArray(st.bars)) st.bars = st.bars.map((b) => ({ ...b, section: id }));
        if (st && st.design_variables) st.design_variables = { ...st.design_variables, section_id: id };
        return g;
      }
      // 逐杆输出：N（压正拉负）、应变 ε、应力 σ、Euler 临界力、利用率 R（强度/稳定取大）
      function barResponse(model, resp, mat, cfg) {
        const E = mat.E_GPa != null ? Number(mat.E_GPa) * 1e3 : null;   // 数值零内置：材料特性只由 L1 传入
        // 材料取值口径与 C-2 一致：design 直接用；否则需 γ_R（默认 1.5 已删）
        const vk = mat.value_kind || 'reference';
        const isDesign = vk === 'design';
        const gm = (cfg && cfg.gamma_R != null) ? Number(cfg.gamma_R)
          : (cfg && cfg.gamma_m != null) ? Number(cfg.gamma_m) : null;
        const mu = Number(cfg && cfg.euler_mu != null ? cfg.euler_mu : 1);
        const ten = mat.tensile_MPa == null ? null
          : (isDesign ? Number(mat.tensile_MPa) : (gm ? Number(mat.tensile_MPa) / gm : null));
        const com = mat.compressive_MPa == null ? null
          : (isDesign ? Number(mat.compressive_MPa) : (gm ? Number(mat.compressive_MPa) / gm : null));
        const byId = {};
        (resp.member_forces || []).forEach((m) => { byId[m.id] = m; });
        return model.bars.map((b) => {
          const sec = schema.SECTIONS[b.section_id] || schema.SECTIONS["2x2"];
          const mf = byId[b.id] || {};
          const A = Number(sec.A_mm2), I = Number(sec.I_min_mm4);
          const L = Number(mf.L_mm != null ? mf.L_mm : b.L_mm || 0);
          const N = Number(mf.N_N || 0);
          const sigma = A > 0 ? N / A : 0;
          const eps = E > 0 && A > 0 ? N / (E * A) : 0;
          const allow = N >= 0 ? com : ten;
          const R_strength = (allow != null && allow > 0) ? Math.abs(sigma) / allow : null;   // 材料缺 → null，不 9.9
          const Ncr = E != null && I > 0 && L > 0 ? Math.PI * Math.PI * E * I / Math.pow(mu * L, 2) : 0;
          const R_stability = N > 0 && Ncr > 0 ? Math.abs(N) / Ncr : 0;
          const parts = [R_strength, R_stability].filter((v) => v != null && Number.isFinite(v));
          const R = parts.length ? Math.max(...parts) : null;
          const r = A > 0 ? Math.sqrt(I / A) : 0;
          return {
            id: b.id, n1: b.n1, n2: b.n2, group: b.group, section: b.section_id,
            section_label: sec.label || b.section_id,
            L_mm: round(L, 3), A_mm2: A, I_min_mm4: I, r_mm: round(r, 5),
            N_N: round(N, 4), strain: round(eps, 9), stress_MPa: round(sigma, 5),
            N_cr_N: round(Ncr, 3), sigma_cr_MPa: A > 0 ? round(Ncr / A, 5) : 0,
            state: N > 0 ? "压" : N < 0 ? "拉" : "零",
            R: R == null ? null : round(R, 5),
            R_strength: R_strength == null ? null : round(R_strength, 5),
            R_stability: round(R_stability, 5),
            governing: (R_strength != null && R_strength >= R_stability) ? (N >= 0 ? "strength_compression" : "strength_tension") : "stability",
            status: R == null ? "undecidable" : R > 1 ? "over" : R >= 0.85 ? "near" : R < 0.3 ? "slack" : "ok"
          };
        });
      }
      /* 三级荷载一次真实求解：L1/L2/L3 各自一套节点位移、杆件 N/ε/σ/R、六判据与反力；
       * 截面 A/I/r 由 section_spec 的几何公式实算，前端只呈现。 */
      function simulateLevels(params) {
        const secInfo = applySectionSpec(params);
        if (secInfo && !secInfo.ok) return { ok: false, error: "截面几何无效：" + secInfo.error };
        if (!params.load_case && !params.custom_loads)
          params.load_case = Array.isArray(params.load_cases) && params.load_cases[0] || "level2_6kg_asym";
        const errs = schema.validateInput(params);
        if (errs.length) return { ok: false, error: "输入校验失败", details: errs };
        const stN = normalizeStructure(params.structure);
        const mat = params.material || {};   // 数值零内置（2026-12-01）：材料特性只来自 L1 传入，不再摊 MATERIAL_REFERENCE
        const model = stN.preset === "transmission_tower" ? geo.buildTowerModel(stN.design_variables, mat) : geo.buildGenericModel(stN);
        const cfg = params.criteria_config || {};
        const cases = Array.isArray(params.load_cases) && params.load_cases.length
          ? params.load_cases : ["level1_4kg_sym", "level2_6kg_asym", "level3_12kg_sym"];
        const zs = Object.values(model.nodes).map((n) => Number(n.z) || 0);
        const Hmm = Math.max(...zs) - Math.min(...zs);
        const ratioDenLv = cfg.deflection_ratio_den != null ? Number(cfg.deflection_ratio_den) : null;   // 不默认 250
        const allowDisp = (ratioDenLv && Hmm > 0) ? Hmm / ratioDenLv : null;
        const levels = cases.map((lc, order) => {
          const pc = { ...params, load_case: lc, case_id: (params.case_id || "canvas") + "__" + lc };
          const resp = stiff.solveFrame(model, pc, mat);
          if (resp.error) return { ok: false, error: "求解失败：" + resp.error };   // 材料特性未声明 → 显式不编数
          const bars = barResponse(model, resp, mat, cfg);
          const nodeMap = resp.node_u || {};
          const nodes = Object.keys(model.nodes).map((id) => {
            const u = nodeMap[id] || {};
            const mag = Number(u.mag || 0);
            return {
              id, x: model.nodes[id].x, y: model.nodes[id].y, z: model.nodes[id].z,
              ux: u.ux != null ? u.ux : 0, uy: u.uy != null ? u.uy : 0, uz: u.uz != null ? u.uz : 0,
              mag, ratio: (allowDisp != null && allowDisp > 0) ? round(mag / allowDisp, 4) : null
            };
          });
          let maxNode = nodes[0] || null;
          nodes.forEach((n) => { if (!maxNode || n.mag > maxNode.mag) maxNode = n; });
          let maxBar = null;
          bars.forEach((b) => {
            if (b.R == null) return;
            if (!maxBar || b.R > maxBar.R) maxBar = b;
          });
          const criteria = crit.evaluateCriteria(model, resp, pc, mat, cfg);
          const lcs = schema.resolveLoadCase(lc, params.custom_loads);
          return {
            order: order + 1, load_case: lc,
            load: lcs ? { kg_left: lcs.kg_left, kg_right: lcs.kg_right, label: lcs.label } : null,
            nodes, bars,
            max_disp_mm: round(Math.max(0, ...nodes.map((n) => n.mag)), 5),
            max_node: maxNode ? { id: maxNode.id, ux: maxNode.ux, uy: maxNode.uy, uz: maxNode.uz, mag: maxNode.mag } : null,
            max_R: maxBar ? maxBar.R : null,
            max_bar: maxBar ? { id: maxBar.id, N_N: maxBar.N_N, stress_MPa: maxBar.stress_MPa, R: maxBar.R, state: maxBar.state, governing: maxBar.governing, section_label: maxBar.section_label } : null,
            criteria,
            reactions: resp.reactions,
            max_stress_MPa: round(Math.max(0, ...bars.map((b) => Math.abs(b.stress_MPa))), 4)
          };
        });
        const now = new Date();
        const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
        const sectionOut = secInfo && secInfo.ok ? secInfo : (() => {
          const first = model.bars[0] && schema.SECTIONS[model.bars[0].section_id];
          if (!first) return null;
          return {
            ok: true, shape: first.family || first.shape || "preset", label: first.label || model.bars[0].section_id,
            b_mm: first.b_mm, A_mm2: first.A_mm2, I_min_mm4: first.I_min_mm4,
            r_mm: Math.sqrt(first.I_min_mm4 / first.A_mm2),
            formula: "查表（截面库 " + (model.bars[0].section_id) + "）", source_kind: first.source_kind || "preset_table"
          };
        })();
        return {
          ok: true, solver: "space_frame", source: params.source || "canvas_edit",
          run: {
            run_id: "LVL-" + stamp + "-" + model.bars.length,
            computed_at: now.toISOString(),
            load_cases: cases,
            nodes: Object.keys(model.nodes).length,
            bars: model.bars.length,
            allow_disp_mm: allowDisp == null ? null : round(allowDisp, 4),
            H_mm: round(Hmm, 3),
            criteria: "criterion C-1..C-6（数值 L1 驱动 · 缺值不可判定）"
          },
          section: sectionOut,
          material: {
            E_GPa: mat.E_GPa != null ? Number(mat.E_GPa) : null,
            tensile_MPa: mat.tensile_MPa != null ? Number(mat.tensile_MPa) : null,
            compressive_MPa: mat.compressive_MPa != null ? Number(mat.compressive_MPa) : null,
            density_g_cm3: mat.density_g_cm3 != null ? Number(mat.density_g_cm3) : null,
            source: mat.E_GPa != null ? 'L1_input' : null,
            note: '数值零内置（2026-12-01）：材料特性只记录 L1 传入值，缺失记 null，不再以示例值顶替'
          },
          levels
        };
      }
      function simulateCanvas(params) {
        const secEnv = applySectionSpec(params);
        if (secEnv && !secEnv.ok) return { ok: false, error: "截面几何无效：" + secEnv.error };
        const errs = schema.validateInput(params);
        if (errs.length) return { ok: false, error: "\u8F93\u5165\u6821\u9A8C\u5931\u8D25", details: errs };
        const st = params.structure;
        const mat = params.material || {};   // 数值零内置（2026-12-01）：材料特性只来自 L1 传入，不再摊 MATERIAL_REFERENCE
        const stN = normalizeStructure(st);
        const model = stN.preset === "transmission_tower" ? geo.buildTowerModel(stN.design_variables, mat) : geo.buildGenericModel(stN);
        const resp = stiff.solveFrame(model, { ...params, structure: stN }, mat);
        const ids = Object.keys(model.nodes);
        const nodes = ids.map((k) => ({ id: k, ...model.nodes[k], ...resp.node_u[k] || {} }));
        const bars = model.bars.map((b) => {
          const mf = resp.member_forces.find((m) => m.id === b.id) || {};
          return {
            id: b.id,
            n1: b.n1,
            n2: b.n2,
            group: b.group,
            N_N: mf.N_N ?? 0,
            stress_MPa: mf.stress_MPa ?? 0,
            L_mm: mf.L_mm ?? b.L_mm
          };
        });
        const mags = nodes.map((n) => n.mag || 0);
        const stresses = bars.map((b) => Math.abs(b.stress_MPa));
        const lcs = schema.resolveLoadCase(params.load_case, params.custom_loads);
        return {
          ok: true,
          case_id: params.case_id || "canvas",
          load_case: params.load_case || "custom",
          load: lcs ? { kg_left: lcs.kg_left, kg_right: lcs.kg_right, label: lcs.label } : null,
          solver: "space_frame",
          source: params.source || "canvas_edit",
          nodes,
          bars,
          feet: model.feet,
          hangs: model.hangs,
          max_disp_mm: round(Math.max(0, ...mags), 5),
          max_stress_MPa: round(Math.max(0, ...stresses), 4),
          reactions: resp.reactions,
          meta: {
            notice: params.source === "builtin_baseline" ? "\u57FA\u4E8E\u5185\u7F6E\u6700\u5C0F\u6A21\u677F\u4E0E\u672A\u6807\u5B9A\u6750\u6599\u53C2\u8003\u503C\uFF0C\u7ED3\u679C\u4EC5\u4F9B\u7ED3\u6784\u8D8B\u52BF\u9884\u89C8\uFF0C\u4E0D\u4F5C\u9A8C\u7B97\u4F9D\u636E" : "\u57FA\u4E8E\u7528\u6237\u753B\u5E03\u6A21\u578B\u4E0E\u58F0\u660E\u53C2\u6570\uFF1B\u6750\u6599/\u622A\u9762\u5047\u5B9A\u89C1 /api/schema\uFF0C\u672A\u7ECF\u5B9E\u6D4B\u6807\u5B9A",
            dataset_version: schema.DATASET_VERSION
          }
        };
      }
      function solveAll(params) {
        const cases = params.load_cases || Object.keys(schema.LOAD_CASES);
        const result = {};
        for (const lc of cases) {
          const p = { ...params, load_case: lc, case_id: `${params.case_id}__${lc}` };
          result[lc] = solve(p);
        }
        return result;
      }
      module.exports = { solve, solveAll, simulateCanvas, simulateLevels, barResponse, applySectionSpec };
    }
  });

  // ../../tower_app/server/parse/cad.js
  var require_cad = __commonJS({
    "../../tower_app/server/parse/cad.js"(exports, module) {
      "use strict";
      function parseDxfPairs(text) {
        const lines = String(text || "").split(/\r?\n/);
        const entities = [];
        let cur = null;
        for (let i = 0; i < lines.length - 1; i += 2) {
          const code = lines[i].trim();
          const value = (lines[i + 1] || "").trim();
          if (code === "0") {
            if (cur) entities.push(cur);
            cur = { type: value, pairs: [] };
          } else if (cur) {
            cur.pairs.push([code, value]);
          }
        }
        if (cur) entities.push(cur);
        return entities;
      }
      function pairGet(pairs, code, defaultValue) {
        const p = pairs.find((x) => x[0] === String(code));
        return p ? p[1] : defaultValue;
      }
      function parseDxf(text, filename) {
        const ents = parseDxfPairs(text);
        const nodes = {};
        const bars = [];
        const warnings = [];
        let nodeSeq = 0, barSeq = 0;
        function nodeKey(x, y, z) {
          const k = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
          if (!nodes[k]) {
            const id = `n${nodeSeq++}`;
            nodes[k] = { id, x, y, z };
          }
          return nodes[k].id;
        }
        let inEntities = false;
        for (const e of ents) {
          if (e.type === "SECTION") {
            const name = pairGet(e.pairs, 2, "");
            inEntities = name === "ENTITIES";
            continue;
          }
          if (e.type === "ENDSEC") {
            inEntities = false;
            continue;
          }
          if (!inEntities) continue;
          if (e.type === "LINE") {
            const x1 = Number(pairGet(e.pairs, 10, 0)), y1 = Number(pairGet(e.pairs, 20, 0)), z1 = Number(pairGet(e.pairs, 30, 0));
            const x2 = Number(pairGet(e.pairs, 11, 0)), y2 = Number(pairGet(e.pairs, 21, 0)), z2 = Number(pairGet(e.pairs, 31, 0));
            if ([x1, y1, z1, x2, y2, z2].every(Number.isFinite)) {
              const a = nodeKey(x1, y1, z1), b = nodeKey(x2, y2, z2);
              if (a !== b) bars.push({ id: `g${barSeq++}`, n1: a, n2: b, group: "cad_line", section: null });
            }
          } else if (e.type === "LWPOLYLINE") {
            const pts = [];
            let curX = 0, curY = 0;
            for (const [code, val] of e.pairs) {
              if (code === "10") curX = Number(val);
              else if (code === "20") curY = Number(val);
              else if (code === "90") {
              }
            }
            pts.length = 0;
            let x = null;
            for (const [code, val] of e.pairs) {
              if (code === "10") x = Number(val);
              else if (code === "20" && x !== null) {
                pts.push([x, Number(val), 0]);
                x = null;
              }
            }
            for (let i = 0; i < pts.length - 1; i++) {
              const a = nodeKey(...pts[i]), b = nodeKey(...pts[i + 1]);
              if (a !== b) bars.push({ id: `g${barSeq++}`, n1: a, n2: b, group: "cad_poly", section: null });
            }
          }
        }
        const nodeList = Object.values(nodes);
        if (!nodeList.length) warnings.push("\u672A\u4ECE DXF \u63D0\u53D6\u5230\u4EFB\u4F55\u8282\u70B9\uFF08\u53EF\u80FD\u4EC5\u542B\u56FE\u5143/\u6807\u6CE8\uFF0C\u6216\u9700 ENTITIES \u6BB5\uFF09");
        if (bars.length && bars.every((b) => !b.section)) warnings.push("DXF \u4E0D\u542B\u622A\u9762\u4FE1\u606F\uFF0C\u987B\u5728\u53C2\u6570\u58F0\u660E\u4E2D\u4E3A\u6746\u4EF6\u6307\u5B9A section");
        return {
          parser: "dxf_text",
          source_file: filename || null,
          structure: {
            preset: "generic",
            nodes: nodeList,
            bars: bars.map((b) => ({ ...b, section: b.section || "3x3" })),
            fixed_nodes: [],
            load_nodes: []
          },
          stats: { entities: ents.length, nodes: nodeList.length, bars: bars.length },
          warnings,
          disclaimer: "CAD \u51E0\u4F55\u63D0\u53D6\u4E3A\u8349\u7A3F\uFF1B\u56FA\u5B9A\u7EA6\u675F\u3001\u52A0\u8F7D\u70B9\u3001\u6750\u6599/\u622A\u9762\u987B\u7531\u7528\u6237\u58F0\u660E\uFF1B\u9ED8\u8BA4\u622A\u9762 3x3 \u4EC5\u5360\u4F4D\uFF0C\u987B\u6838\u5BF9"
        };
      }
      module.exports = { parseDxf, parseDxfPairs };
    }
  });

  // ../../tower_app/server/parse/designBook.js
  var require_designBook = __commonJS({
    "../../tower_app/server/parse/designBook.js"(exports, module) {
      "use strict";
      var { SECTIONS } = require_schema();
      function num(s) {
        const m = String(s).match(/-?\d+(?:\.\d+)?/);
        return m ? Number(m[0]) : null;
      }
      function parseDesignBook(text, filename) {
        const t = String(text || "");
        const found = {};
        const notes = [];
        const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (const sid of Object.keys(SECTIONS)) {
          const alias = {
            "2x2": /2\s*[x×*]\s*2|930[×x]\s*2/,
            "3x3": /3\s*[x×*]\s*3|930[×x]\s*3/,
            "6x1": /6\s*[x×*]\s*1/,
            bark_single: /竹皮.{0,6}0\.?2|单层竹皮/,
            bark_double: /竹皮.{0,6}0\.?35|双层竹皮/
          }[sid];
          if (alias && alias.test(t)) {
            found.section_id = sid;
            break;
          }
        }
        if (!found.section_id) notes.push("\u672A\u8BC6\u522B\u622A\u9762\u89C4\u683C\uFF0C\u8BF7\u5728\u53C2\u6570\u58F0\u660E\u4E2D\u6307\u5B9A section_id");
        const density = t.match(/密度[^\d]{0,8}([\d.]+)\s*g\/?cm|密度[^\d]{0,8}([\d.]+)/);
        if (density) found.density_g_cm3 = num(density[1] || density[2]);
        const tensile = t.match(/(?:顺纹)?抗拉[^\d]{0,8}([\d.]+)\s*MPa/);
        if (tensile) found.tensile_MPa = num(tensile[1]);
        const comp = t.match(/(?:顺纹)?抗压[^\d]{0,8}([\d.]+)\s*MPa/);
        if (comp) found.compressive_MPa = num(comp[1]);
        const emod = t.match(/(?:弹性模量|E\s*=)[^\d]{0,8}([\d.]+)\s*GPa/);
        if (emod) found.E_GPa = num(emod[1]);
        const height = t.match(/塔高[^\d]{0,6}(\d+)|高度[^\d]{0,6}(\d+)\s*mm/);
        if (height) found.tower_height_mm = num(height[1] || height[2]);
        const hang = t.match(/挂点[^\d]{0,8}([\d.]+)\s*mm|间距[^\d]{0,8}([\d.]+)\s*mm/);
        if (hang) found.hang_distance_mm = num(hang[1] || hang[2]);
        const loads = {};
        for (const [label, re] of [
          ["\u4E00\u7EA7", /一级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/],
          ["\u4E8C\u7EA7", /二级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/],
          ["\u4E09\u7EA7", /三级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/]
        ]) {
          const m = t.match(re);
          if (m) loads[label] = num(m[1]);
        }
        if (Object.keys(loads).length) found.loads_detected = loads;
        const screws = t.match(/(\d+)\s*(?:颗|个)\s*螺钉|螺钉[^\d]{0,6}(\d+)/);
        if (screws) found.screw_count = num(screws[1] || screws[2]);
        return {
          parser: "rule_based",
          source_file: filename || null,
          extracted: found,
          unresolved: notes,
          preview_lines: lines.slice(0, 8),
          disclaimer: "\u89C4\u5219\u63D0\u53D6\u4E3A\u8349\u7A3F\uFF0C\u6240\u6709\u6570\u503C\u987B\u7531\u7528\u6237\u6838\u5BF9\u58F0\u660E\u540E\u624D\u8FDB\u5165\u8BA1\u7B97\uFF1B\u672A\u8BC6\u522B\u9879\u4E0D\u586B\u4F30\u7B97\u503C"
        };
      }
      module.exports = { parseDesignBook };
    }
  });

  // reqcore.js
  var require_reqcore = __commonJS({
    "reqcore.js"(exports, module) {
      "use strict";
      var DOMAIN_HINTS = {
        "\u8F93\u7535\u5854/\u9AD8\u8038\u7ED3\u6784": ["\u8F93\u7535\u5854", "\u76F4\u7EBF\u5854", "\u8010\u5F20\u5854", "\u683C\u6784", "\u5854\u8EAB", "\u6A2A\u62C5", "\u9AD8\u8038", "\u94C1\u5854", "\u5854\u67B6"],
        "\u6865\u6881\u7ED3\u6784": ["\u6865\u6881", "\u6865\u9762", "\u4E3B\u6881", "\u6865\u58A9", "\u62C9\u7D22", "\u659C\u62C9", "\u62F1\u6865", "\u6865\u5854", "\u7BB1\u6881"],
        "\u5EFA\u7B51\u7ED3\u6784": ["\u697C\u677F", "\u6846\u67B6", "\u6881\u67F1", "\u526A\u529B\u5899", "\u5C4B\u76D6", "\u7F51\u67B6", "\u5EFA\u7B51", "\u5382\u623F", "\u67F1\u7F51"],
        "\u673A\u68B0/\u673A\u6784": ["\u673A\u6784", "\u8FDE\u6746", "\u9F7F\u8F6E", "\u652F\u67B6", "\u673A\u68B0\u81C2", "\u4F20\u52A8", "\u51F8\u8F6E", "\u673A\u67B6"],
        "\u901A\u7528\u7ED3\u6784/\u6841\u67B6\u6A21\u578B": ["\u6841\u67B6", "\u7ED3\u6784", "\u6746\u4EF6", "\u8282\u70B9", "\u652F\u5EA7", "\u6A21\u578B", "\u6784\u4EF6", "\u6846\u67B6"]
      };
      var OBJECT_HINTS = ["\u5854", "\u6865", "\u6881", "\u67B6", "\u6841\u67B6", "\u673A\u6784", "\u652F\u67B6", "\u6A21\u578B", "\u7ED3\u6784", "\u5C4B\u76D6", "\u67F1", "\u677F"];
      var GOAL_HINTS = {
        "\u8F7B\u91CF\u5316/\u7ED3\u6784\u6548\u7387": ["\u66F4\u8F7B", "\u6700\u8F7B", "\u81EA\u91CD", "\u51CF\u91CD", "\u91CD\u91CF\u6700\u5C0F", "\u7528\u6750\u6700\u5C11", "\u7701\u6599"],
        "\u627F\u8F7D\u529B/\u5F3A\u5EA6": ["\u627F\u8F7D", "\u4E0D\u5012\u584C", "\u8377\u8F7D", "\u52A0\u8F7D", "\u6301\u8377", "\u6297\u62C9", "\u6297\u538B", "\u5F3A\u5EA6", "\u7834\u574F\u8377\u8F7D"],
        "\u521A\u5EA6/\u53D8\u5F62\u63A7\u5236": ["\u53D8\u5F62", "\u6320\u5EA6", "\u521A\u5EA6", "\u5F39\u6027\u6A21\u91CF", "\u4F4D\u79FB", "\u4FA7\u79FB"],
        "\u7A33\u5B9A/\u5931\u7A33\u63A7\u5236": ["\u5931\u7A33", "\u7A33\u5B9A", "\u5C48\u66F2", "\u957F\u7EC6\u6BD4", "\u503E\u8986", "\u5C40\u90E8\u7A33\u5B9A"]
      };
      var TASK_MARKERS = ["\u8BBE\u8BA1", "\u8981\u6C42", "\u8D5B\u9898", "\u7ADE\u8D5B", "\u642D\u5EFA", "\u5236\u4F5C", "\u5EFA\u9020", "\u5EFA\u6A21", "\u7ED3\u6784", "\u8377\u8F7D", "\u52A0\u8F7D", "\u7EA6\u675F"];
      var NON_STRUCT_MARKERS = ["\u8BD7\u6B4C", "\u5C0F\u8BF4", "\u83DC\u8C31", "\u6B4C\u8BCD", "\u6563\u6587", "\u4F5C\u6587\u9898"];
      function countOf(text, w) {
        let n = 0, i = 0;
        while ((i = text.indexOf(w, i)) !== -1) {
          n++;
          i += w.length;
        }
        return n;
      }
      function sentences(text) {
        return text.split(/[。！？\n；;]+/).map((p) => p.replace(/^[ \t、,，:：·\-—]+|[ \t、,，:：·\-—]+$/g, "")).filter(Boolean);
      }
      function dedup(seq, key) {
        const seen = /* @__PURE__ */ new Set(), out = [];
        for (const x of seq) {
          const k = key(x);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(x);
        }
        return out;
      }
      function clip(s, n, fromEnd = true) {
        s = s.replace(/^[（(]?\d+[.、)）]?\s*/, "").replace(/^提示\s*\d*\s*/, "").replace(/^[ ，,。；;：:、·\-—]+|[ ，,。；;：:、·\-—]+$/g, "");
        return s.length > n ? fromEnd ? s.slice(-n) : s.slice(0, n) : s;
      }
      function detectTask(text, sents) {
        const specific = {};
        for (const [d, words] of Object.entries(DOMAIN_HINTS)) {
          if (d === "\u901A\u7528\u7ED3\u6784/\u6841\u67B6\u6A21\u578B") continue;
          specific[d] = words.reduce((a, w) => a + countOf(text, w), 0);
        }
        const fallback = DOMAIN_HINTS["\u901A\u7528\u7ED3\u6784/\u6841\u67B6\u6A21\u578B"].reduce((a, w) => a + countOf(text, w), 0);
        const skeys = Object.keys(specific);
        let domain;
        if (skeys.length && Math.max(...skeys.map((k) => specific[k])) > 0) domain = skeys.reduce((a, b) => specific[a] >= specific[b] ? a : b);
        else if (fallback > 0) domain = "\u901A\u7528\u7ED3\u6784/\u6841\u67B6\u6A21\u578B";
        else domain = "\u7ED3\u6784\u8BBE\u8BA1\u4EFB\u52A1";
        const goals = Object.entries(GOAL_HINTS).filter(([n, ws]) => ws.some((w) => text.includes(w))).map(([n]) => n);
        let objectWord = "";
        for (const w of OBJECT_HINTS) {
          if (text.includes(w)) {
            objectWord = w;
            break;
          }
        }
        const isTask = TASK_MARKERS.some((m) => text.includes(m)) && !NON_STRUCT_MARKERS.some((m) => text.includes(m));
        let one = "\u8FD9\u662F\u4E00\u9053\u300C" + domain + "\u300D\u8BBE\u8BA1\u4EFB\u52A1";
        if (objectWord) one += "\uFF0C\u8BBE\u8BA1\u5BF9\u8C61\u662F" + objectWord;
        if (goals.length) one += "\uFF0C\u91CD\u70B9\u8003\u5BDF" + goals.join("\u3001");
        one += "\u3002\u4E0B\u9762\u7ED9\u51FA\u9700\u8981\u76F4\u63A5\u843D\u5B9E\u7684\u7EA6\u675F\u3001\u5224\u636E\u4E0E\u5173\u952E\u5173\u7CFB\u3002";
        return { domain, object: objectWord || domain, goals, is_task: isTask, one_liner: one };
      }
      var UNIT_RE = "(mm|cm|kg|kN|MPa|GPa|%|\xB0|\u79D2|\u4E2A|\u9897|\u6839|\u5757|mm\xB2|cm\xB2|m|g|t|N|s)";
      var NUM_UNIT = new RegExp("(\\d+(?:\\.\\d+)?)\\s*" + UNIT_RE, "gi");
      var UNIT_DIM = { mm: "geometry", cm: "geometry", m: "geometry", kg: "loads", g: "loads", t: "loads", N: "loads", kN: "loads", MPa: "material", GPa: "material", "\u4E2A": "connection", "\u9897": "connection", "\u6839": "connection", "\u5757": "connection", s: "sequence", "\u79D2": "sequence", "%": "other", "\xB0": "other" };
      var UNIT_DEFAULT = { mm: "\u957F\u5EA6", cm: "\u957F\u5EA6", m: "\u957F\u5EA6", kg: "\u8D28\u91CF", g: "\u8D28\u91CF", t: "\u8D28\u91CF", N: "\u529B", kN: "\u529B", MPa: "\u5E94\u529B/\u5F3A\u5EA6", GPa: "\u5F39\u6027\u6A21\u91CF", "\u4E2A": "\u6570\u91CF", "\u9897": "\u6570\u91CF", "\u6839": "\u6570\u91CF", "\u5757": "\u6570\u91CF", s: "\u65F6\u957F", "\u79D2": "\u65F6\u957F", "%": "\u6BD4\u4F8B", "\xB0": "\u89D2\u5EA6" };
      var DIM_LABEL = { geometry: "\u51E0\u4F55\u5C3A\u5BF8", loads: "\u8377\u8F7D\u5DE5\u51B5", material: "\u6750\u6599\u53C2\u6570", connection: "\u8FDE\u63A5\u4E0E\u6784\u9020", sequence: "\u52A0\u8F7D\u65F6\u5E8F", other: "\u5176\u5B83\u91CF\u5316\u8981\u6C42" };
      var CTX_DIM = [["connection", ["\u87BA\u9489", "\u87BA\u4E1D", "\u951A\u56FA", "\u67F1\u811A", "\u87BA\u6813", "\u8FDE\u63A5", "\u80F6", "\u710A\u63A5"]], ["geometry", ["\u9AD8\u5EA6", "\u5C3A\u5BF8", "\u8DDD\u79BB", "\u95F4\u8DDD", "\u957F", "\u5BBD", "\u5E95\u9762", "\u9876\u9762", "\u5916\u8F6E\u5ED3", "\u60AC\u6311"]], ["loads", ["\u52A0\u8F7D", "\u8377\u8F7D", "\u781D\u7801", "\u6301\u8377", "\u6302\u8F7D", "\u914D\u91CD"]], ["material", ["\u5F39\u6027\u6A21\u91CF", "\u6297\u62C9", "\u6297\u538B", "\u5F3A\u5EA6", "\u5BC6\u5EA6", "\u6750\u6599"]], ["sequence", ["\u7B2C\u4E00\u7EA7", "\u7B2C\u4E8C\u7EA7", "\u4E09\u7EA7", "\u9010\u7EA7", "\u5206\u7EA7", "\u6301\u8377"]]];
      function contextKey(prefix, unit) {
        let p = prefix.replace(/^[（(]?\d+[.、)）]?\s*/, "").replace(/^[ ，,。；;：:、·\-—]+|[ ，,。；;：:、·\-—]+$/g, "");
        return p ? p.length > 10 ? p.slice(-10) : p : UNIT_DEFAULT[unit] || unit;
      }
      function extractConstraints(text, sents) {
        const items = [];
        let m;
        NUM_UNIT.lastIndex = 0;
        while ((m = NUM_UNIT.exec(text)) !== null) {
          let num = m[1], unit = m[2];
          unit = ["mm", "cm", "kg", "mpa", "gpa", "kn"].includes(unit.toLowerCase()) ? unit.toLowerCase() : unit;
          const s = sents.find((x) => x.includes(m[0])) || "";
          let dim = UNIT_DIM[unit] || "other";
          for (const [d2, kws] of CTX_DIM) {
            if (kws.some((k) => s.includes(k))) {
              dim = d2;
              break;
            }
          }
          const key = contextKey(text.slice(Math.max(0, m.index - 12), m.index), unit);
          items.push({ key, value: num, unit, dim, evidence: s.slice(0, 80) });
        }
        const d = dedup(items, (x) => x.key + "|" + x.value + "|" + x.unit);
        const dims = {};
        for (const [k, label] of Object.entries(DIM_LABEL)) {
          const vals = d.filter((i) => i.dim === k);
          dims[k] = { label, filled: !!vals.length, items: vals.slice(0, 12) };
        }
        return { dims, count: d.length };
      }
      var VERDICT_WORDS = ["\u4E0D\u5F97", "\u4E0D\u80FD", "\u4E25\u7981", "\u7981\u6B62", "\u5FC5\u987B", "\u9700\u8981", "\u8981\u6C42", "\u5E94\u4E88", "\u5E94", "\u81F3\u5C11", "\u81F3\u591A", "\u4E0D\u8D85\u8FC7", "\u8D85\u8FC7", "\u6700\u5927", "\u6700\u5C0F", "\u4E0A\u9650", "\u4E0B\u9650", "\u7F5A", "\u6263", "\u5931\u7A33", "\u7834\u574F", "\u5012\u584C", "\u574D\u584C", "\u5C48\u66F2", "\u65AD\u88C2", "\u503E\u8986", "\u5D29\u8131", "\u7834\u574F", "\u4E0D\u5141\u8BB8", "\u89C6\u4E3A", "\u5224\u5B9A", "\u8BA1\u5206", "\u8BA1\u91CD"];
      function extractVerdicts(sents) {
        const out = [];
        for (const s of sents) {
          if (/^\s*表\s*\d/.test(s) || s.length <= 12 && (s.includes("\u8868") || s.includes("\u56FE"))) continue;
          const hit = VERDICT_WORDS.filter((w) => s.includes(w));
          if (!hit.length) continue;
          const kind = ["\u5931\u7A33", "\u7834\u574F", "\u5012\u584C", "\u574D\u584C", "\u5C48\u66F2", "\u65AD\u88C2", "\u503E\u8986", "\u5D29\u8131"].some((w) => s.includes(w)) ? "\u5931\u6548\u6A21\u5F0F" : ["\u4E0D\u5F97", "\u4E0D\u80FD", "\u4E25\u7981", "\u4E0A\u9650", "\u4E0B\u9650", "\u4E0D\u8D85\u8FC7", "\u8D85\u8FC7", "\u81F3\u5C11", "\u81F3\u591A"].some((w) => s.includes(w)) ? "\u91CF\u5316\u7EA2\u7EBF" : "\u8BBE\u8BA1\u8981\u6C42";
          out.push({ kind, text: clip(s, 90, false), hits: hit.slice(0, 4) });
        }
        return dedup(out, (x) => x.text).slice(0, 14);
      }
      var LINK_PATTERNS = [[/由于|因为|导致|引起|使得|造成|致使|所以|因此|从而|故|因而/, "\u56E0\u679C"], [/若|如果|一旦|前提是|当.{0,8}时/, "\u6761\u4EF6"], [/越.{0,14}越|相比|比|反之|然而|另一方面|而/, "\u6743\u8861"], [/不得|不能|严禁|必须|需要|要求|应予|应|至少|至多|不超过|超过/, "\u7EA6\u675F"], [/先|再|然后|之后|最后|逐级|分级|第[一二三1-3]级/, "\u65F6\u5E8F"], [/失稳|破坏|倒塌|坍塌|屈曲|断裂|倾覆|崩脱/, "\u5931\u6548"]];
      var REL_GUIDE = { "\u56E0\u679C": "\u8FD9\u662F\u4E00\u4E2A\u56E0\u679C\u5DE5\u51B5\uFF1A\u6761\u4EF6\u4E00\u53D8\uFF0C\u7ED3\u6784\u7684\u53D7\u529B/\u54CD\u5E94\u968F\u4E4B\u6539\u53D8\u2014\u2014\u8003\u5BDF\u7684\u662F\u8FD9\u79CD\u53D8\u5316\u4E0B\u7ED3\u6784\u625B\u4E0D\u625B\u5F97\u4F4F\u3002", "\u6761\u4EF6": "\u8FD9\u662F\u4E00\u4E2A\u524D\u63D0\uFF1A\u6761\u4EF6\u6210\u7ACB\u65F6\u7ED3\u6784\u624D\u8FDB\u5165\u5BF9\u5E94\u7684\u53D7\u529B\u6216\u5224\u5B9A\u72B6\u6001\u3002", "\u6743\u8861": "\u8FD9\u8BF4\u660E\u4E24\u4E2A\u91CF\u76F8\u4E92\u5236\u7EA6\uFF0C\u8BBE\u8BA1\u8981\u5728\u5176\u95F4\u53D6\u5E73\u8861\uFF0C\u4E0D\u80FD\u53EA\u987E\u4E00\u5934\u3002", "\u7EA6\u675F": "\u8FD9\u662F\u786C\u6027\u9650\u5B9A\uFF1A\u7ED3\u6784\u5FC5\u987B\u843D\u5728\u8FB9\u754C/\u6570\u91CF\u5185\uFF0C\u8D85\u51FA\u5373\u4E0D\u6210\u7ACB\u3002", "\u65F6\u5E8F": "\u8FD9\u662F\u53D7\u529B\u6216\u64CD\u4F5C\u7684\u5148\u540E\u987A\u5E8F\uFF1A\u987A\u5E8F\u9519\u4F1A\u8BA9\u52A0\u8F7D\u8DEF\u5F84\u3001\u5C3A\u5BF8\u57FA\u51C6\u5931\u6548\u3002", "\u5931\u6548": "\u8FD9\u662F\u5931\u6548\u8DEF\u5F84\uFF1A\u4E00\u65E6\u51FA\u73B0\u5373\u5224\u5931\u8D25\uFF0C\u662F\u6700\u8BE5\u8BBE\u9632\u7684\u8584\u5F31\u73AF\u8282\u3002" };
      function relationMeaning(kind, a, link, b) {
        return "\u300C" + a + "\u300D\u901A\u8FC7\u300C" + link + "\u300D\u5173\u8054\u5230\u300C" + b + "\u300D\u2014\u2014" + (REL_GUIDE[kind] || "\u9700\u5728\u8BBE\u8BA1\u4E2D\u843D\u5B9E\u3002");
      }
      function extractRelations(sents) {
        const out = [];
        for (const s of sents) {
          let chosen = null;
          for (const [pat, kind2] of LINK_PATTERNS) {
            const mm2 = pat.exec(s);
            if (mm2) {
              chosen = { mm: mm2, kind: kind2, pat };
              break;
            }
          }
          if (!chosen) continue;
          const { mm, kind } = chosen;
          const a = clip(s.slice(0, mm.index), 16, true), b = clip(s.slice(mm.index + mm[0].length), 20, false);
          if (!a || !b) continue;
          const link = mm[0];
          out.push({ kind, from: a, link, to: b, meaning: relationMeaning(kind, a, link, b), evidence: s.slice(0, 110) });
        }
        return dedup(out, (x) => x.from + "|" + x.link + "|" + x.to).slice(0, 12);
      }
      var WHY_RULES = [
        [/失稳|屈曲|断裂|倒塌|坍塌|倾覆|脱落|松脱|崩脱|破坏|零分|不得分|视为失败/, "\u5931\u6548\u6A21\u5F0F", "\u8FD9\u662F\u70B9\u540D\u7684\u5931\u6548\u8DEF\u5F84\uFF1A\u4E00\u65E6\u53D1\u751F\u5373\u5224\u5931\u8D25\uFF0C\u662F\u8BBE\u8BA1\u65F6\u6700\u8BE5\u8BBE\u9632\u7684\u73AF\u8282\u3002\u5199\u6210\u7EA2\u7EBF\uFF0C\u770B\u7684\u662F\u7ED3\u6784\u6216\u52A0\u8F7D\u8DEF\u5F84\u5728\u6700\u4E0D\u5229\u65F6\u523B\u4F1A\u4E0D\u4F1A\u5148\u57AE\u3002"],
        [/挠度|变形|位移|刚度|下垂/, "\u521A\u5EA6\u53D8\u5F62", "\u8FD9\u662F\u521A\u5EA6\u5E95\u7EBF\uFF1A\u53D8\u5F62\u8FC7\u5927\u4F1A\u6539\u53D8\u51E0\u4F55\u3001\u653E\u5927\u4E8C\u9636\u6548\u5E94\uFF0C\u8FDB\u800C\u6539\u53D8\u5185\u529B\u5206\u5E03\u3002\u8BBE\u5B83\uFF0C\u770B\u7684\u662F\u7ED3\u6784\u53D7\u8F7D\u540E\u662F\u5426\u8FD8\u4FDD\u6301\u8BBE\u8BA1\u5F62\u72B6\u3002"],
        [/螺丝|螺栓|连接|粘接|焊接|节点|支座|锚|绑|绳|挂|固定于/, "\u8FDE\u63A5\u4F20\u529B", "\u8FDE\u63A5\u662F\u8377\u8F7D\u4F20\u8FDB\u7ED3\u6784\u7684\u5FC5\u7ECF\u8DEF\u5F84\uFF1A\u8282\u70B9\u4E00\u65E6\u677E\u8131\uFF0C\u5C40\u90E8\u5931\u6548\u4F1A\u6CBF\u6746\u7CFB\u6269\u5C55\u6210\u6574\u4F53\u95EE\u9898\u3002\u5BF9\u8FDE\u63A5\u4E0B\u4E0B\u9650\uFF0C\u770B\u7684\u662F\u4F20\u529B\u8DEF\u5F84\u662F\u5426\u53EF\u9760\u3002"],
        [/轮廓|区域|包络|范围|尺寸|距离|高度|宽度|跨度|±|超过\s*\d|\d+\s*mm/, "\u51E0\u4F55\u7CBE\u5EA6", "\u8FD9\u662F\u53EF\u68C0\u6D4B\u3001\u53EF\u590D\u6838\u7684\u51E0\u4F55\u786C\u6307\u6807\uFF1A\u5C3A\u5BF8\u4E00\u53D8\uFF0C\u52A0\u8F7D\u529B\u81C2\u4E0E\u652F\u627F\u4F4D\u7F6E\u5C31\u53D8\uFF0C\u53D7\u529B\u8FB9\u754C\u968F\u4E4B\u6539\u53D8\u3002\u8BBE\u4E3A\u7EA2\u7EBF\uFF0C\u770B\u7684\u662F\u5C3A\u5BF8\u7CBE\u5EA6\u4E0E\u7528\u6750\u662F\u5426\u843D\u5728\u5141\u8BB8\u5305\u7EDC\u5185\u3002"],
        [/砝码|荷载|加载|持荷|逐级|分级|第[一二三1-3]级|\d+\s*kg|重量/, "\u52A0\u8F7D\u5DE5\u51B5", "\u52A0\u8F7D\u6761\u4EF6\u5B9A\u4E49\u4E86\u7ED3\u6784\u771F\u6B63\u8981\u625B\u7684\u5DE5\u51B5\uFF1A\u504F\u8F7D\u3001\u5206\u7EA7\u52A0\u8F7D\u4F1A\u5F15\u5165\u626D\u8F6C\u4E0E\u4E0D\u5747\u5300\u8F74\u529B\uFF0C\u6BD4\u5BF9\u79F0\u5747\u5E03\u66F4\u82DB\u523B\u3002\u5224\u636E\u56F4\u7ED5\u5B83\u8BBE\uFF0C\u770B\u7684\u662F\u7ED3\u6784\u5728\u975E\u5BF9\u79F0\u53D7\u529B\u4E0B\u662F\u5426\u4ECD\u7AD9\u5F97\u4F4F\u3002"],
        [/用材|材料|最少|节省|根数|数量|重量|质量/, "\u7528\u6750\u6548\u7387", "\u8FD9\u662F\u5728\u7EA6\u675F\u6750\u6599\u7528\u91CF\uFF1A\u7ED9\u5B9A\u6750\u6599\u4E0B\u628A\u627F\u8F7D\u505A\u5230\u6700\u5927\uFF0C\u6216\u6EE1\u8DB3\u627F\u8F7D\u4E0B\u7528\u6750\u6700\u5C11\u3002\u5B83\u770B\u7684\u662F\u7ED3\u6784\u6548\u7387\uFF0C\u4E0D\u662F\u628A\u6599\u5806\u5F97\u8D8A\u591A\u8D8A\u597D\u3002"],
        [/检测|测量|验收|超差|工具|制作|分钟|时间/, "\u5236\u4F5C\u9A8C\u6536", "\u8FD9\u662F\u5236\u4F5C\u4E0E\u9A8C\u6536\u7684\u7A0B\u5E8F\u7EA6\u675F\uFF1A\u7ED3\u6784\u518D\u5408\u7406\uFF0C\u5C3A\u5BF8\u4E0D\u5408\u683C\u6216\u6D41\u7A0B\u4E0D\u7B26\u4E5F\u4E0D\u88AB\u8BA4\u53EF\u3002\u5B83\u4FDD\u8BC1\u8BBE\u8BA1\u80FD\u88AB\u516C\u5E73\u590D\u6838\u3002"]
      ];
      function structuralWhy(text) {
        let best = null, bestScore = 0;
        for (const [pat, theme, why] of WHY_RULES) {
          const hits = text.match(new RegExp(pat.source, "g"));
          const score = hits ? hits.length : 0;
          if (score > bestScore) {
            best = { theme, why };
            bestScore = score;
          }
        }
        return best || { theme: "\u7ED3\u6784\u5408\u7406\u6027", why: "\u8FD9\u6761\u8981\u6C42\u754C\u5B9A\u4E86\u7ED3\u6784\u5FC5\u987B\u6EE1\u8DB3\u7684\u6761\u4EF6\uFF1B\u8FDD\u53CD\u4E86\u5B83\uFF0C\u8BBE\u8BA1\u5C31\u4E0D\u6210\u7ACB\u3002" };
      }
      function hanSet(s) {
        return new Set(s.match(/[\u4e00-\u9fa5]{2,}/g) || []);
      }
      function gate(task, constraints, verdicts, relations) {
        const dimsFilled = Object.values(constraints.dims).filter((v) => v.filled).length;
        const dimsTotal = Object.keys(DIM_LABEL).length;
        const nCon = constraints.count, nVer = verdicts.length, nRel = relations.length;
        let verdict, note;
        if (!task.is_task) {
          verdict = "rejected";
          note = "\u672A\u8BC6\u522B\u5230\u660E\u786E\u7684\u7ED3\u6784\u8BBE\u8BA1\u4EFB\u52A1\u8981\u7D20\uFF08\u7F3A\u5BF9\u8C61/\u7EA6\u675F/\u5224\u636E\uFF09\uFF0C\u4E0D\u5957\u6A21\u677F\u3001\u4E0D\u81EA\u8BF4\u81EA\u8BDD\u3002";
        } else if (dimsFilled >= 2 && (nVer >= 2 || nRel >= 3)) {
          verdict = "accepted";
          note = "\u8BC6\u522B\u4E3A\u300C" + task.domain + "\u300D\u8BBE\u8BA1\u4EFB\u52A1\uFF1A" + nCon + " \u9879\u786C\u7EA6\u675F\u3001" + nVer + " \u6761\u5224\u636E/\u5931\u6548\u70B9\u3001" + nRel + " \u6761\u6761\u4EF6\u5173\u7CFB\uFF0C\u53EF\u8FDB\u5165\u4ECE\u96F6\u642D\u5EFA\u8F85\u52A9\u6D41\u7A0B\u3002";
        } else if (dimsFilled >= 1 || nVer >= 1) {
          verdict = "partial";
          note = "\u8BFB\u5230\u90E8\u5206\u8BBE\u8BA1\u8981\u7D20\uFF08\u7EA6\u675F " + nCon + " \u9879\u3001\u5224\u636E " + nVer + " \u6761\u3001\u5173\u7CFB " + nRel + " \u6761\uFF09\uFF0C\u5EFA\u8BAE\u8865\u5145\u5C3A\u5BF8/\u8377\u8F7D/\u6750\u6599/\u5224\u5B9A\u6761\u4EF6\u3002";
        } else {
          verdict = "rejected";
          note = "\u6587\u672C\u672A\u7ED9\u51FA\u53EF\u8BA1\u7B97\u7684\u8BBE\u8BA1\u8981\u6C42\uFF08\u65E0\u6570\u503C\u7EA6\u675F\u3001\u65E0\u5224\u636E\uFF09\uFF0C\u65E0\u6CD5\u8FDB\u5165\u7ED3\u6784\u8F85\u52A9\u8BBE\u8BA1\u3002";
        }
        return { verdict, note, dims_filled: dimsFilled, dims_total: dimsTotal, constraints: nCon, verdicts: nVer, relations: nRel, domain: task.domain };
      }
      function readRequirement(text, name) {
        const sents = sentences(text);
        const task = detectTask(text, sents);
        const constraints = extractConstraints(text, sents);
        const verdicts = extractVerdicts(sents);
        const relations = extractRelations(sents);
        for (const v of verdicts) {
          const { theme, why } = structuralWhy(v.text);
          v.why = why;
          v.theme = theme;
          let best = null, bestov = 0;
          const vcore = hanSet(v.text);
          for (const r of relations) {
            const rcore = hanSet(r.evidence);
            let ov = 0;
            for (const x of vcore) if (rcore.has(x)) ov++;
            if (ov > bestov) {
              best = r;
              bestov = ov;
            }
          }
          v.relation = best && bestov >= 2 ? { kind: best.kind, from: best.from, link: best.link, to: best.to, meaning: best.meaning } : null;
        }
        const gd = gate(task, constraints, verdicts, relations);
        return {
          name: name || "\u672A\u547D\u540D\u8981\u6C42",
          text_len: text.length,
          brief: task,
          constraints,
          verdicts,
          relations,
          gate: gd,
          boundary: "\u8BC4\u5206\u4E0D\u662F\u627F\u8BFA\uFF0C\u4F46\u8BC4\u5206\u4F9D\u636E\u5FC5\u987B\u8BB2\u6E05\u695A\uFF1A\u8D5B\u9898\u770B\u7684\u662F\u2460\u5C3A\u5BF8\u7CBE\u5EA6\uFF08\u80FD\u5426\u843D\u5728\u51E0\u4F55\u5305\u7EDC/\u5BB9\u5DEE\u5185\uFF09\u2461\u7528\u6750\u6548\u7387\u2462\u4F20\u529B\u8DEF\u5F84\u53EF\u9760\uFF08\u8FDE\u63A5\u3001\u951A\u56FA\u3001\u6297\u504F\u8F7D\uFF09\u2463\u521A\u5EA6\u4E0E\u7A33\u5B9A\u3002\u4E0B\u9762\u6BCF\u6761\u5224\u636E\u90FD\u6807\u51FA\u5B83\u4E3A\u4EC0\u4E48\u8FD9\u4E48\u5B9A\u3001\u8FDD\u53CD\u4E86\u4F1A\u600E\u6837\u3002\u6211\u4EEC\u4E0D\u627F\u8BFA\u4EFB\u4F55\u5206\u6570\u6216\u540D\u6B21\u3002"
        };
      }
      module.exports = { readRequirement };
    }
  });

  // ../../tower_app/node_modules/fflate/lib/worker.cjs
  var require_worker = __commonJS({
    "../../tower_app/node_modules/fflate/lib/worker.cjs"(exports) {
      "use strict";
      var ch2 = {};
      exports.default = (function(c, id, msg, transfer, cb) {
        var w = new Worker(ch2[id] || (ch2[id] = URL.createObjectURL(new Blob([
          c + ';addEventListener("error",function(e){e=e.error;postMessage({$e$:[e.message,e.code,e.stack]})})'
        ], { type: "text/javascript" }))));
        w.onmessage = function(e) {
          var d = e.data, ed = d.$e$;
          if (ed) {
            var err = new Error(ed[0]);
            err["code"] = ed[1];
            err.stack = ed[2];
            cb(err, null);
          } else
            cb(null, d);
        };
        w.postMessage(msg, transfer);
        return w;
      });
    }
  });

  // ../../tower_app/node_modules/fflate/lib/index.cjs
  var require_lib = __commonJS({
    "../../tower_app/node_modules/fflate/lib/index.cjs"(exports) {
      "use strict";
      exports.deflate = deflate;
      exports.deflateSync = deflateSync;
      exports.inflate = inflate;
      exports.inflateSync = inflateSync;
      exports.gzip = gzip;
      exports.compress = gzip;
      exports.gzipSync = gzipSync;
      exports.compressSync = gzipSync;
      exports.gunzip = gunzip;
      exports.gunzipSync = gunzipSync;
      exports.zlib = zlib;
      exports.zlibSync = zlibSync;
      exports.unzlib = unzlib;
      exports.unzlibSync = unzlibSync;
      exports.gzip = gzip;
      exports.compress = gzip;
      exports.decompress = decompress;
      exports.decompressSync = decompressSync;
      exports.strToU8 = strToU8;
      exports.strFromU8 = strFromU8;
      exports.zip = zip;
      exports.zipSync = zipSync;
      exports.unzip = unzip;
      exports.unzipSync = unzipSync;
      var node_worker_1 = require_worker();
      var u8 = Uint8Array;
      var u16 = Uint16Array;
      var i32 = Int32Array;
      var fleb = new u8([
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        1,
        1,
        1,
        1,
        2,
        2,
        2,
        2,
        3,
        3,
        3,
        3,
        4,
        4,
        4,
        4,
        5,
        5,
        5,
        5,
        0,
        /* unused */
        0,
        0,
        /* impossible */
        0
      ]);
      var fdeb = new u8([
        0,
        0,
        0,
        0,
        1,
        1,
        2,
        2,
        3,
        3,
        4,
        4,
        5,
        5,
        6,
        6,
        7,
        7,
        8,
        8,
        9,
        9,
        10,
        10,
        11,
        11,
        12,
        12,
        13,
        13,
        /* unused */
        0,
        0
      ]);
      var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
      var freb = function(eb, start) {
        var b = new u16(31);
        for (var i2 = 0; i2 < 31; ++i2) {
          b[i2] = start += 1 << eb[i2 - 1];
        }
        var r = new i32(b[30]);
        for (var i2 = 1; i2 < 30; ++i2) {
          for (var j = b[i2]; j < b[i2 + 1]; ++j) {
            r[j] = j - b[i2] << 5 | i2;
          }
        }
        return { b, r };
      };
      var _a = freb(fleb, 2);
      var fl = _a.b;
      var revfl = _a.r;
      fl[28] = 258, revfl[258] = 28;
      var _b = freb(fdeb, 0);
      var fd = _b.b;
      var revfd = _b.r;
      var rev = new u16(32768);
      for (i = 0; i < 32768; ++i) {
        x = (i & 43690) >> 1 | (i & 21845) << 1;
        x = (x & 52428) >> 2 | (x & 13107) << 2;
        x = (x & 61680) >> 4 | (x & 3855) << 4;
        rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
      }
      var x;
      var i;
      var hMap = (function(cd, mb, r) {
        var s = cd.length;
        var i2 = 0;
        var l = new u16(mb);
        for (; i2 < s; ++i2) {
          if (cd[i2])
            ++l[cd[i2] - 1];
        }
        var le = new u16(mb);
        for (i2 = 1; i2 < mb; ++i2) {
          le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
        }
        var co;
        if (r) {
          co = new u16(1 << mb);
          var rvb = 15 - mb;
          for (i2 = 0; i2 < s; ++i2) {
            if (cd[i2]) {
              var sv = i2 << 4 | cd[i2];
              var r_1 = mb - cd[i2];
              var v = le[cd[i2] - 1]++ << r_1;
              for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
                co[rev[v] >> rvb] = sv;
              }
            }
          }
        } else {
          co = new u16(s);
          for (i2 = 0; i2 < s; ++i2) {
            if (cd[i2]) {
              co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
            }
          }
        }
        return co;
      });
      var flt = new u8(288);
      for (i = 0; i < 144; ++i)
        flt[i] = 8;
      var i;
      for (i = 144; i < 256; ++i)
        flt[i] = 9;
      var i;
      for (i = 256; i < 280; ++i)
        flt[i] = 7;
      var i;
      for (i = 280; i < 288; ++i)
        flt[i] = 8;
      var i;
      var fdt = new u8(32);
      for (i = 0; i < 32; ++i)
        fdt[i] = 5;
      var i;
      var flm = /* @__PURE__ */ hMap(flt, 9, 0);
      var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
      var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
      var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
      var max = function(a) {
        var m = a[0];
        for (var i2 = 1; i2 < a.length; ++i2) {
          if (a[i2] > m)
            m = a[i2];
        }
        return m;
      };
      var bits = function(d, p, m) {
        var o = p / 8 | 0;
        return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
      };
      var bits16 = function(d, p) {
        var o = p / 8 | 0;
        return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
      };
      var shft = function(p) {
        return (p + 7) / 8 | 0;
      };
      var slc = function(v, s, e) {
        if (s == null || s < 0)
          s = 0;
        if (e == null || e > v.length)
          e = v.length;
        return new u8(v.subarray(s, e));
      };
      exports.FlateErrorCode = {
        UnexpectedEOF: 0,
        InvalidBlockType: 1,
        InvalidLengthLiteral: 2,
        InvalidDistance: 3,
        StreamFinished: 4,
        NoStreamHandler: 5,
        InvalidHeader: 6,
        NoCallback: 7,
        InvalidUTF8: 8,
        ExtraFieldTooLong: 9,
        InvalidDate: 10,
        FilenameTooLong: 11,
        StreamFinishing: 12,
        InvalidZipData: 13,
        UnknownCompressionMethod: 14
      };
      var ec = [
        "unexpected EOF",
        "invalid block type",
        "invalid length/literal",
        "invalid distance",
        "stream finished",
        "no stream handler",
        ,
        // determined by compression function
        "no callback",
        "invalid UTF-8 data",
        "extra field too long",
        "date not in range 1980-2099",
        "filename too long",
        "stream finishing",
        "invalid zip data"
        // determined by unknown compression method
      ];
      var err = function(ind, msg, nt) {
        var e = new Error(msg || ec[ind]);
        e.code = ind;
        if (Error.captureStackTrace)
          Error.captureStackTrace(e, err);
        if (!nt)
          throw e;
        return e;
      };
      var inflt = function(dat, st, buf, dict) {
        var sl = dat.length, dl = dict ? dict.length : 0;
        if (!sl || st.f && !st.l)
          return buf || new u8(0);
        var noBuf = !buf;
        var resize = noBuf || st.i != 2;
        var noSt = st.i;
        if (noBuf)
          buf = new u8(sl * 3);
        var cbuf = function(l2) {
          var bl = buf.length;
          if (l2 > bl) {
            var nbuf = new u8(Math.max(bl * 2, l2));
            nbuf.set(buf);
            buf = nbuf;
          }
        };
        var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
        var tbts = sl * 8;
        do {
          if (!lm) {
            final = bits(dat, pos, 1);
            var type = bits(dat, pos + 1, 3);
            pos += 3;
            if (!type) {
              var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
              if (t > sl) {
                if (noSt)
                  err(0);
                break;
              }
              if (resize)
                cbuf(bt + l);
              buf.set(dat.subarray(s, t), bt);
              st.b = bt += l, st.p = pos = t * 8, st.f = final;
              continue;
            } else if (type == 1)
              lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
            else if (type == 2) {
              var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
              var tl = hLit + bits(dat, pos + 5, 31) + 1;
              pos += 14;
              var ldt = new u8(tl);
              var clt = new u8(19);
              for (var i2 = 0; i2 < hcLen; ++i2) {
                clt[clim[i2]] = bits(dat, pos + i2 * 3, 7);
              }
              pos += hcLen * 3;
              var clb = max(clt), clbmsk = (1 << clb) - 1;
              var clm = hMap(clt, clb, 1);
              for (var i2 = 0; i2 < tl; ) {
                var r = clm[bits(dat, pos, clbmsk)];
                pos += r & 15;
                var s = r >> 4;
                if (s < 16) {
                  ldt[i2++] = s;
                } else {
                  var c = 0, n = 0;
                  if (s == 16)
                    n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i2 - 1];
                  else if (s == 17)
                    n = 3 + bits(dat, pos, 7), pos += 3;
                  else if (s == 18)
                    n = 11 + bits(dat, pos, 127), pos += 7;
                  while (n--)
                    ldt[i2++] = c;
                }
              }
              var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
              lbt = max(lt);
              dbt = max(dt);
              lm = hMap(lt, lbt, 1);
              dm = hMap(dt, dbt, 1);
            } else
              err(1);
            if (pos > tbts) {
              if (noSt)
                err(0);
              break;
            }
          }
          if (resize)
            cbuf(bt + 131072);
          var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
          var lpos = pos;
          for (; ; lpos = pos) {
            var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
            pos += c & 15;
            if (pos > tbts) {
              if (noSt)
                err(0);
              break;
            }
            if (!c)
              err(2);
            if (sym < 256)
              buf[bt++] = sym;
            else if (sym == 256) {
              lpos = pos, lm = null;
              break;
            } else {
              var add = sym - 254;
              if (sym > 264) {
                var i2 = sym - 257, b = fleb[i2];
                add = bits(dat, pos, (1 << b) - 1) + fl[i2];
                pos += b;
              }
              var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
              if (!d)
                err(3);
              pos += d & 15;
              var dt = fd[dsym];
              if (dsym > 3) {
                var b = fdeb[dsym];
                dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
              }
              if (pos > tbts) {
                if (noSt)
                  err(0);
                break;
              }
              if (resize)
                cbuf(bt + 131072);
              var end = bt + add;
              if (bt < dt) {
                var shift = dl - dt, dend = Math.min(dt, end);
                if (shift + bt < 0)
                  err(3);
                for (; bt < dend; ++bt)
                  buf[bt] = dict[shift + bt];
              }
              for (; bt < end; ++bt)
                buf[bt] = buf[bt - dt];
            }
          }
          st.l = lm, st.p = lpos, st.b = bt, st.f = final;
          if (lm)
            final = 1, st.m = lbt, st.d = dm, st.n = dbt;
        } while (!final);
        return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
      };
      var wbits = function(d, p, v) {
        v <<= p & 7;
        var o = p / 8 | 0;
        d[o] |= v;
        d[o + 1] |= v >> 8;
      };
      var wbits16 = function(d, p, v) {
        v <<= p & 7;
        var o = p / 8 | 0;
        d[o] |= v;
        d[o + 1] |= v >> 8;
        d[o + 2] |= v >> 16;
      };
      var hTree = function(d, mb) {
        var t = [];
        for (var i2 = 0; i2 < d.length; ++i2) {
          if (d[i2])
            t.push({ s: i2, f: d[i2] });
        }
        var s = t.length;
        var t2 = t.slice();
        if (!s)
          return { t: et, l: 0 };
        if (s == 1) {
          var v = new u8(t[0].s + 1);
          v[t[0].s] = 1;
          return { t: v, l: 1 };
        }
        t.sort(function(a, b) {
          return a.f - b.f;
        });
        t.push({ s: -1, f: 25001 });
        var l = t[0], r = t[1], i0 = 0, i1 = 1, i22 = 2;
        t[0] = { s: -1, f: l.f + r.f, l, r };
        while (i1 != s - 1) {
          l = t[t[i0].f < t[i22].f ? i0++ : i22++];
          r = t[i0 != i1 && t[i0].f < t[i22].f ? i0++ : i22++];
          t[i1++] = { s: -1, f: l.f + r.f, l, r };
        }
        var maxSym = t2[0].s;
        for (var i2 = 1; i2 < s; ++i2) {
          if (t2[i2].s > maxSym)
            maxSym = t2[i2].s;
        }
        var tr = new u16(maxSym + 1);
        var mbt = ln(t[i1 - 1], tr, 0);
        if (mbt > mb) {
          var i2 = 0, dt = 0;
          var lft = mbt - mb, cst = 1 << lft;
          t2.sort(function(a, b) {
            return tr[b.s] - tr[a.s] || a.f - b.f;
          });
          for (; i2 < s; ++i2) {
            var i2_1 = t2[i2].s;
            if (tr[i2_1] > mb) {
              dt += cst - (1 << mbt - tr[i2_1]);
              tr[i2_1] = mb;
            } else
              break;
          }
          dt >>= lft;
          while (dt > 0) {
            var i2_2 = t2[i2].s;
            if (tr[i2_2] < mb)
              dt -= 1 << mb - tr[i2_2]++ - 1;
            else
              ++i2;
          }
          for (; i2 >= 0 && dt; --i2) {
            var i2_3 = t2[i2].s;
            if (tr[i2_3] == mb) {
              --tr[i2_3];
              ++dt;
            }
          }
          mbt = mb;
        }
        return { t: new u8(tr), l: mbt };
      };
      var ln = function(n, l, d) {
        return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
      };
      var lc = function(c) {
        var s = c.length;
        while (s && !c[--s])
          ;
        var cl = new u16(++s);
        var cli = 0, cln = c[0], cls = 1;
        var w = function(v) {
          cl[cli++] = v;
        };
        for (var i2 = 1; i2 <= s; ++i2) {
          if (c[i2] == cln && i2 != s)
            ++cls;
          else {
            if (!cln && cls > 2) {
              for (; cls > 138; cls -= 138)
                w(32754);
              if (cls > 2) {
                w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
                cls = 0;
              }
            } else if (cls > 3) {
              w(cln), --cls;
              for (; cls > 6; cls -= 6)
                w(8304);
              if (cls > 2)
                w(cls - 3 << 5 | 8208), cls = 0;
            }
            while (cls--)
              w(cln);
            cls = 1;
            cln = c[i2];
          }
        }
        return { c: cl.subarray(0, cli), n: s };
      };
      var clen = function(cf, cl) {
        var l = 0;
        for (var i2 = 0; i2 < cl.length; ++i2)
          l += cf[i2] * cl[i2];
        return l;
      };
      var wfblk = function(out, pos, dat) {
        var s = dat.length;
        var o = shft(pos + 2);
        out[o] = s & 255;
        out[o + 1] = s >> 8;
        out[o + 2] = out[o] ^ 255;
        out[o + 3] = out[o + 1] ^ 255;
        for (var i2 = 0; i2 < s; ++i2)
          out[o + i2 + 4] = dat[i2];
        return (o + 4 + s) * 8;
      };
      var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
        wbits(out, p++, final);
        ++lf[256];
        var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
        var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
        var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
        var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
        var lcfreq = new u16(19);
        for (var i2 = 0; i2 < lclt.length; ++i2)
          ++lcfreq[lclt[i2] & 31];
        for (var i2 = 0; i2 < lcdt.length; ++i2)
          ++lcfreq[lcdt[i2] & 31];
        var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
        var nlcc = 19;
        for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
          ;
        var flen = bl + 5 << 3;
        var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
        var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
        if (bs >= 0 && flen <= ftlen && flen <= dtlen)
          return wfblk(out, p, dat.subarray(bs, bs + bl));
        var lm, ll, dm, dl;
        wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
        if (dtlen < ftlen) {
          lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
          var llm = hMap(lct, mlcb, 0);
          wbits(out, p, nlc - 257);
          wbits(out, p + 5, ndc - 1);
          wbits(out, p + 10, nlcc - 4);
          p += 14;
          for (var i2 = 0; i2 < nlcc; ++i2)
            wbits(out, p + 3 * i2, lct[clim[i2]]);
          p += 3 * nlcc;
          var lcts = [lclt, lcdt];
          for (var it = 0; it < 2; ++it) {
            var clct = lcts[it];
            for (var i2 = 0; i2 < clct.length; ++i2) {
              var len = clct[i2] & 31;
              wbits(out, p, llm[len]), p += lct[len];
              if (len > 15)
                wbits(out, p, clct[i2] >> 5 & 127), p += clct[i2] >> 12;
            }
          }
        } else {
          lm = flm, ll = flt, dm = fdm, dl = fdt;
        }
        for (var i2 = 0; i2 < li; ++i2) {
          var sym = syms[i2];
          if (sym > 255) {
            var len = sym >> 18 & 31;
            wbits16(out, p, lm[len + 257]), p += ll[len + 257];
            if (len > 7)
              wbits(out, p, sym >> 23 & 31), p += fleb[len];
            var dst = sym & 31;
            wbits16(out, p, dm[dst]), p += dl[dst];
            if (dst > 3)
              wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
          } else {
            wbits16(out, p, lm[sym]), p += ll[sym];
          }
        }
        wbits16(out, p, lm[256]);
        return p + ll[256];
      };
      var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
      var et = /* @__PURE__ */ new u8(0);
      var dflt = function(dat, lvl, plvl, pre, post, st) {
        var s = st.z || dat.length;
        var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
        var w = o.subarray(pre, o.length - post);
        var lst = st.l;
        var pos = (st.r || 0) & 7;
        if (lvl) {
          if (pos)
            w[0] = st.r >> 3;
          var opt = deo[lvl - 1];
          var n = opt >> 13, c = opt & 8191;
          var msk_1 = (1 << plvl) - 1;
          var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
          var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
          var hsh = function(i3) {
            return (dat[i3] ^ dat[i3 + 1] << bs1_1 ^ dat[i3 + 2] << bs2_1) & msk_1;
          };
          var syms = new i32(25e3);
          var lf = new u16(288), df = new u16(32);
          var lc_1 = 0, eb = 0, i2 = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
          for (; i2 + 2 < s; ++i2) {
            var hv = hsh(i2);
            var imod = i2 & 32767, pimod = head[hv];
            prev[imod] = pimod;
            head[hv] = imod;
            if (wi <= i2) {
              var rem = s - i2;
              if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
                pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i2 - bs, pos);
                li = lc_1 = eb = 0, bs = i2;
                for (var j = 0; j < 286; ++j)
                  lf[j] = 0;
                for (var j = 0; j < 30; ++j)
                  df[j] = 0;
              }
              var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
              if (rem > 2 && hv == hsh(i2 - dif)) {
                var maxn = Math.min(n, rem) - 1;
                var maxd = Math.min(32767, i2);
                var ml = Math.min(258, rem);
                while (dif <= maxd && --ch_1 && imod != pimod) {
                  if (dat[i2 + l] == dat[i2 + l - dif]) {
                    var nl = 0;
                    for (; nl < ml && dat[i2 + nl] == dat[i2 + nl - dif]; ++nl)
                      ;
                    if (nl > l) {
                      l = nl, d = dif;
                      if (nl > maxn)
                        break;
                      var mmd = Math.min(dif, nl - 2);
                      var md = 0;
                      for (var j = 0; j < mmd; ++j) {
                        var ti = i2 - dif + j & 32767;
                        var pti = prev[ti];
                        var cd = ti - pti & 32767;
                        if (cd > md)
                          md = cd, pimod = ti;
                      }
                    }
                  }
                  imod = pimod, pimod = prev[imod];
                  dif += imod - pimod & 32767;
                }
              }
              if (d) {
                syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
                var lin = revfl[l] & 31, din = revfd[d] & 31;
                eb += fleb[lin] + fdeb[din];
                ++lf[257 + lin];
                ++df[din];
                wi = i2 + l;
                ++lc_1;
              } else {
                syms[li++] = dat[i2];
                ++lf[dat[i2]];
              }
            }
          }
          for (i2 = Math.max(i2, wi); i2 < s; ++i2) {
            syms[li++] = dat[i2];
            ++lf[dat[i2]];
          }
          pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i2 - bs, pos);
          if (!lst) {
            st.r = pos & 7 | w[pos / 8 | 0] << 3;
            pos -= 7;
            st.h = head, st.p = prev, st.i = i2, st.w = wi;
          }
        } else {
          for (var i2 = st.w || 0; i2 < s + lst; i2 += 65535) {
            var e = i2 + 65535;
            if (e >= s) {
              w[pos / 8 | 0] = lst;
              e = s;
            }
            pos = wfblk(w, pos + 1, dat.subarray(i2, e));
          }
          st.i = s;
        }
        return slc(o, 0, pre + shft(pos) + post);
      };
      var crct = /* @__PURE__ */ (function() {
        var t = new Int32Array(256);
        for (var i2 = 0; i2 < 256; ++i2) {
          var c = i2, k = 9;
          while (--k)
            c = (c & 1 && -306674912) ^ c >>> 1;
          t[i2] = c;
        }
        return t;
      })();
      var crc = function() {
        var c = -1;
        return {
          p: function(d) {
            var cr = c;
            for (var i2 = 0; i2 < d.length; ++i2)
              cr = crct[cr & 255 ^ d[i2]] ^ cr >>> 8;
            c = cr;
          },
          d: function() {
            return ~c;
          }
        };
      };
      var adler = function() {
        var a = 1, b = 0;
        return {
          p: function(d) {
            var n = a, m = b;
            var l = d.length | 0;
            for (var i2 = 0; i2 != l; ) {
              var e = Math.min(i2 + 2655, l);
              for (; i2 < e; ++i2)
                m += n += d[i2];
              n = (n & 65535) + 15 * (n >> 16), m = (m & 65535) + 15 * (m >> 16);
            }
            a = n, b = m;
          },
          d: function() {
            a %= 65521, b %= 65521;
            return (a & 255) << 24 | (a & 65280) << 8 | (b & 255) << 8 | b >> 8;
          }
        };
      };
      var dopt = function(dat, opt, pre, post, st) {
        if (!st) {
          st = { l: 1 };
          if (opt.dictionary) {
            var dict = opt.dictionary.subarray(-32768);
            var newDat = new u8(dict.length + dat.length);
            newDat.set(dict);
            newDat.set(dat, dict.length);
            dat = newDat;
            st.w = dict.length;
          }
        }
        return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
      };
      var mrg = function(a, b) {
        var o = {};
        for (var k in a)
          o[k] = a[k];
        for (var k in b)
          o[k] = b[k];
        return o;
      };
      var wcln = function(fn, fnStr, td2) {
        var dt = fn();
        var st = fn.toString();
        var ks = st.slice(st.indexOf("[") + 1, st.lastIndexOf("]")).replace(/\s+/g, "").split(",");
        for (var i2 = 0; i2 < dt.length; ++i2) {
          var v = dt[i2], k = ks[i2];
          if (typeof v == "function") {
            fnStr += ";" + k + "=";
            var st_1 = v.toString();
            if (v.prototype) {
              if (st_1.indexOf("[native code]") != -1) {
                var spInd = st_1.indexOf(" ", 8) + 1;
                fnStr += st_1.slice(spInd, st_1.indexOf("(", spInd));
              } else {
                fnStr += st_1;
                for (var t in v.prototype)
                  fnStr += ";" + k + ".prototype." + t + "=" + v.prototype[t].toString();
              }
            } else
              fnStr += st_1;
          } else
            td2[k] = v;
        }
        return fnStr;
      };
      var ch = [];
      var cbfs = function(v) {
        var tl = [];
        for (var k in v) {
          if (v[k].buffer) {
            tl.push((v[k] = new v[k].constructor(v[k])).buffer);
          }
        }
        return tl;
      };
      var wrkr = function(fns, init, id, cb) {
        if (!ch[id]) {
          var fnStr = "", td_1 = {}, m = fns.length - 1;
          for (var i2 = 0; i2 < m; ++i2)
            fnStr = wcln(fns[i2], fnStr, td_1);
          ch[id] = { c: wcln(fns[m], fnStr, td_1), e: td_1 };
        }
        var td2 = mrg({}, ch[id].e);
        return (0, node_worker_1.default)(ch[id].c + ";onmessage=function(e){for(var k in e.data)self[k]=e.data[k];onmessage=" + init.toString() + "}", id, td2, cbfs(td2), cb);
      };
      var bInflt = function() {
        return [u8, u16, i32, fleb, fdeb, clim, fl, fd, flrm, fdrm, rev, ec, hMap, max, bits, bits16, shft, slc, err, inflt, inflateSync, pbf, gopt];
      };
      var bDflt = function() {
        return [u8, u16, i32, fleb, fdeb, clim, revfl, revfd, flm, flt, fdm, fdt, rev, deo, et, hMap, wbits, wbits16, hTree, ln, lc, clen, wfblk, wblk, shft, slc, dflt, dopt, deflateSync, pbf];
      };
      var gze = function() {
        return [gzh, gzhl, wbytes, crc, crct];
      };
      var guze = function() {
        return [gzs, gzl];
      };
      var zle = function() {
        return [zlh, wbytes, adler];
      };
      var zule = function() {
        return [zls];
      };
      var pbf = function(msg) {
        return postMessage(msg, [msg.buffer]);
      };
      var gopt = function(o) {
        return o && {
          out: o.size && new u8(o.size),
          dictionary: o.dictionary
        };
      };
      var cbify = function(dat, opts, fns, init, id, cb) {
        var w = wrkr(fns, init, id, function(err2, dat2) {
          w.terminate();
          cb(err2, dat2);
        });
        w.postMessage([dat, opts], opts.consume ? [dat.buffer] : []);
        return function() {
          w.terminate();
        };
      };
      var astrm = function(strm) {
        strm.ondata = function(dat, final) {
          return postMessage([dat, final], [dat.buffer]);
        };
        return function(ev) {
          if (ev.data[0]) {
            strm.push(ev.data[0], ev.data[1]);
            postMessage([ev.data[0].length]);
          } else
            strm.flush(ev.data[1]);
        };
      };
      var astrmify = function(fns, strm, opts, init, id, flush, ext) {
        var t;
        var w = wrkr(fns, init, id, function(err2, dat) {
          if (err2)
            w.terminate(), strm.ondata.call(strm, err2);
          else if (!Array.isArray(dat))
            ext(dat);
          else if (dat.length == 1) {
            strm.queuedSize -= dat[0];
            if (strm.ondrain)
              strm.ondrain(dat[0]);
          } else {
            if (dat[1])
              w.terminate();
            strm.ondata.call(strm, err2, dat[0], dat[1]);
          }
        });
        w.postMessage(opts);
        strm.queuedSize = 0;
        strm.push = function(d, f) {
          if (!strm.ondata)
            err(5);
          if (t)
            strm.ondata(err(4, 0, 1), null, !!f);
          strm.queuedSize += d.length;
          w.postMessage([d, t = f], d.buffer instanceof ArrayBuffer ? [d.buffer] : []);
        };
        strm.terminate = function() {
          w.terminate();
        };
        if (flush) {
          strm.flush = function(sync) {
            w.postMessage([0, sync]);
          };
        }
      };
      var b2 = function(d, b) {
        return d[b] | d[b + 1] << 8;
      };
      var b4 = function(d, b) {
        return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
      };
      var b8 = function(d, b) {
        return b4(d, b) + b4(d, b + 4) * 4294967296;
      };
      var wbytes = function(d, b, v) {
        for (; v; ++b)
          d[b] = v, v >>>= 8;
      };
      var gzh = function(c, o) {
        var fn = o.filename;
        c[0] = 31, c[1] = 139, c[2] = 8, c[8] = o.level < 2 ? 4 : o.level == 9 ? 2 : 0, c[9] = 3;
        if (o.mtime != 0)
          wbytes(c, 4, Math.floor(new Date(o.mtime || Date.now()) / 1e3));
        if (fn) {
          c[3] = 8;
          for (var i2 = 0; i2 <= fn.length; ++i2)
            c[i2 + 10] = fn.charCodeAt(i2);
        }
      };
      var gzs = function(d) {
        if (d[0] != 31 || d[1] != 139 || d[2] != 8)
          err(6, "invalid gzip data");
        var flg = d[3];
        var st = 10;
        if (flg & 4)
          st += (d[10] | d[11] << 8) + 2;
        for (var zs = (flg >> 3 & 1) + (flg >> 4 & 1); zs > 0; zs -= !d[st++])
          ;
        return st + (flg & 2);
      };
      var gzl = function(d) {
        var l = d.length;
        return (d[l - 4] | d[l - 3] << 8 | d[l - 2] << 16 | d[l - 1] << 24) >>> 0;
      };
      var gzhl = function(o) {
        return 10 + (o.filename ? o.filename.length + 1 : 0);
      };
      var zlh = function(c, o) {
        var lv = o.level, fl2 = lv == 0 ? 0 : lv < 6 ? 1 : lv == 9 ? 3 : 2;
        c[0] = 120, c[1] = fl2 << 6 | (o.dictionary && 32);
        c[1] |= 31 - (c[0] << 8 | c[1]) % 31;
        if (o.dictionary) {
          var h = adler();
          h.p(o.dictionary);
          wbytes(c, 2, h.d());
        }
      };
      var zls = function(d, dict) {
        if ((d[0] & 15) != 8 || d[0] >> 4 > 7 || (d[0] << 8 | d[1]) % 31)
          err(6, "invalid zlib data");
        if ((d[1] >> 5 & 1) == +!dict)
          err(6, "invalid zlib data: " + (d[1] & 32 ? "need" : "unexpected") + " dictionary");
        return (d[1] >> 3 & 4) + 2;
      };
      function StrmOpt(opts, cb) {
        if (typeof opts == "function")
          cb = opts, opts = {};
        this.ondata = cb;
        return opts;
      }
      var Deflate = /* @__PURE__ */ (function() {
        function Deflate2(opts, cb) {
          if (typeof opts == "function")
            cb = opts, opts = {};
          this.ondata = cb;
          this.o = opts || {};
          this.s = { l: 0, i: 32768, w: 32768, z: 32768 };
          this.b = new u8(98304);
          if (this.o.dictionary) {
            var dict = this.o.dictionary.subarray(-32768);
            this.b.set(dict, 32768 - dict.length);
            this.s.i = 32768 - dict.length;
          }
        }
        Deflate2.prototype.p = function(c, f) {
          this.ondata(dopt(c, this.o, 0, 0, this.s), f);
        };
        Deflate2.prototype.push = function(chunk, final) {
          if (!this.ondata)
            err(5);
          if (this.s.l)
            err(4);
          var endLen = chunk.length + this.s.z;
          if (endLen > this.b.length) {
            if (endLen > 2 * this.b.length - 32768) {
              var newBuf = new u8(endLen & -32768);
              newBuf.set(this.b.subarray(0, this.s.z));
              this.b = newBuf;
            }
            var split = this.b.length - this.s.z;
            this.b.set(chunk.subarray(0, split), this.s.z);
            this.s.z = this.b.length;
            this.p(this.b, false);
            this.b.set(this.b.subarray(-32768));
            this.b.set(chunk.subarray(split), 32768);
            this.s.z = chunk.length - split + 32768;
            this.s.i = 32766, this.s.w = 32768;
          } else {
            this.b.set(chunk, this.s.z);
            this.s.z += chunk.length;
          }
          this.s.l = final & 1;
          if (this.s.z > this.s.w + 8191 || final) {
            this.p(this.b, final || false);
            this.s.w = this.s.i, this.s.i -= 2;
          }
          if (final) {
            this.s = this.o = {};
            this.b = et;
          }
        };
        Deflate2.prototype.flush = function(sync) {
          if (!this.ondata)
            err(5);
          if (this.s.l)
            err(4);
          this.p(this.b, false);
          this.s.w = this.s.i, this.s.i -= 2;
          if (sync) {
            var c = new u8(6);
            c[0] = this.s.r >> 3;
            var ep = wfblk(c, this.s.r, et);
            this.s.r = 0;
            this.ondata(c.subarray(0, ep >> 3), false);
          }
        };
        return Deflate2;
      })();
      exports.Deflate = Deflate;
      var AsyncDeflate = /* @__PURE__ */ (function() {
        function AsyncDeflate2(opts, cb) {
          astrmify([
            bDflt,
            function() {
              return [astrm, Deflate];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Deflate(ev.data);
            onmessage = astrm(strm);
          }, 6, 1);
        }
        return AsyncDeflate2;
      })();
      exports.AsyncDeflate = AsyncDeflate;
      function deflate(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bDflt
        ], function(ev) {
          return pbf(deflateSync(ev.data[0], ev.data[1]));
        }, 0, cb);
      }
      function deflateSync(data, opts) {
        return dopt(data, opts || {}, 0, 0);
      }
      var Inflate = /* @__PURE__ */ (function() {
        function Inflate2(opts, cb) {
          if (typeof opts == "function")
            cb = opts, opts = {};
          this.ondata = cb;
          var dict = opts && opts.dictionary && opts.dictionary.subarray(-32768);
          this.s = { i: 0, b: dict ? dict.length : 0 };
          this.o = new u8(32768);
          this.p = new u8(0);
          if (dict)
            this.o.set(dict);
        }
        Inflate2.prototype.e = function(c) {
          if (!this.ondata)
            err(5);
          if (this.d)
            err(4);
          if (!this.p.length)
            this.p = c;
          else if (c.length) {
            var n = new u8(this.p.length + c.length);
            n.set(this.p), n.set(c, this.p.length), this.p = n;
          }
        };
        Inflate2.prototype.c = function(final) {
          this.s.i = +(this.d = final || false);
          var bts = this.s.b;
          var dt = inflt(this.p, this.s, this.o);
          this.ondata(slc(dt, bts, this.s.b), this.d);
          this.o = slc(dt, this.s.b - 32768), this.s.b = this.o.length;
          this.p = slc(this.p, this.s.p / 8 | 0), this.s.p &= 7;
        };
        Inflate2.prototype.push = function(chunk, final) {
          this.e(chunk), this.c(final);
        };
        return Inflate2;
      })();
      exports.Inflate = Inflate;
      var AsyncInflate = /* @__PURE__ */ (function() {
        function AsyncInflate2(opts, cb) {
          astrmify([
            bInflt,
            function() {
              return [astrm, Inflate];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Inflate(ev.data);
            onmessage = astrm(strm);
          }, 7, 0);
        }
        return AsyncInflate2;
      })();
      exports.AsyncInflate = AsyncInflate;
      function inflate(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bInflt
        ], function(ev) {
          return pbf(inflateSync(ev.data[0], gopt(ev.data[1])));
        }, 1, cb);
      }
      function inflateSync(data, opts) {
        return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
      }
      var Gzip = /* @__PURE__ */ (function() {
        function Gzip2(opts, cb) {
          this.c = crc();
          this.l = 0;
          this.v = 1;
          Deflate.call(this, opts, cb);
        }
        Gzip2.prototype.push = function(chunk, final) {
          this.c.p(chunk);
          this.l += chunk.length;
          Deflate.prototype.push.call(this, chunk, final);
        };
        Gzip2.prototype.p = function(c, f) {
          var raw = dopt(c, this.o, this.v && gzhl(this.o), f && 8, this.s);
          if (this.v)
            gzh(raw, this.o), this.v = 0;
          if (f)
            wbytes(raw, raw.length - 8, this.c.d()), wbytes(raw, raw.length - 4, this.l);
          this.ondata(raw, f);
        };
        Gzip2.prototype.flush = function(sync) {
          Deflate.prototype.flush.call(this, sync);
        };
        return Gzip2;
      })();
      exports.Gzip = Gzip;
      exports.Compress = Gzip;
      var AsyncGzip = /* @__PURE__ */ (function() {
        function AsyncGzip2(opts, cb) {
          astrmify([
            bDflt,
            gze,
            function() {
              return [astrm, Deflate, Gzip];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Gzip(ev.data);
            onmessage = astrm(strm);
          }, 8, 1);
        }
        return AsyncGzip2;
      })();
      exports.AsyncGzip = AsyncGzip;
      exports.AsyncCompress = AsyncGzip;
      function gzip(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bDflt,
          gze,
          function() {
            return [gzipSync];
          }
        ], function(ev) {
          return pbf(gzipSync(ev.data[0], ev.data[1]));
        }, 2, cb);
      }
      function gzipSync(data, opts) {
        if (!opts)
          opts = {};
        var c = crc(), l = data.length;
        c.p(data);
        var d = dopt(data, opts, gzhl(opts), 8), s = d.length;
        return gzh(d, opts), wbytes(d, s - 8, c.d()), wbytes(d, s - 4, l), d;
      }
      var Gunzip = /* @__PURE__ */ (function() {
        function Gunzip2(opts, cb) {
          this.v = 1;
          this.r = 0;
          Inflate.call(this, opts, cb);
        }
        Gunzip2.prototype.push = function(chunk, final) {
          Inflate.prototype.e.call(this, chunk);
          this.r += chunk.length;
          if (this.v) {
            var p = this.p.subarray(this.v - 1);
            var s = p.length > 3 ? gzs(p) : 4;
            if (s > p.length) {
              if (!final)
                return;
            } else if (this.v > 1 && this.onmember) {
              this.onmember(this.r - p.length);
            }
            this.p = p.subarray(s), this.v = 0;
          }
          Inflate.prototype.c.call(this, 0);
          if (this.s.f && !this.s.l) {
            this.v = shft(this.s.p) + 9;
            this.s = { i: 0 };
            this.o = new u8(0);
            this.push(new u8(0), final);
          } else if (final) {
            Inflate.prototype.c.call(this, final);
          }
        };
        return Gunzip2;
      })();
      exports.Gunzip = Gunzip;
      var AsyncGunzip = /* @__PURE__ */ (function() {
        function AsyncGunzip2(opts, cb) {
          var _this = this;
          astrmify([
            bInflt,
            guze,
            function() {
              return [astrm, Inflate, Gunzip];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Gunzip(ev.data);
            strm.onmember = function(offset) {
              return postMessage(offset);
            };
            onmessage = astrm(strm);
          }, 9, 0, function(offset) {
            return _this.onmember && _this.onmember(offset);
          });
        }
        return AsyncGunzip2;
      })();
      exports.AsyncGunzip = AsyncGunzip;
      function gunzip(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bInflt,
          guze,
          function() {
            return [gunzipSync];
          }
        ], function(ev) {
          return pbf(gunzipSync(ev.data[0], ev.data[1]));
        }, 3, cb);
      }
      function gunzipSync(data, opts) {
        var st = gzs(data);
        if (st + 8 > data.length)
          err(6, "invalid gzip data");
        return inflt(data.subarray(st, -8), { i: 2 }, opts && opts.out || new u8(gzl(data)), opts && opts.dictionary);
      }
      var Zlib = /* @__PURE__ */ (function() {
        function Zlib2(opts, cb) {
          this.c = adler();
          this.v = 1;
          Deflate.call(this, opts, cb);
        }
        Zlib2.prototype.push = function(chunk, final) {
          this.c.p(chunk);
          Deflate.prototype.push.call(this, chunk, final);
        };
        Zlib2.prototype.p = function(c, f) {
          var raw = dopt(c, this.o, this.v && (this.o.dictionary ? 6 : 2), f && 4, this.s);
          if (this.v)
            zlh(raw, this.o), this.v = 0;
          if (f)
            wbytes(raw, raw.length - 4, this.c.d());
          this.ondata(raw, f);
        };
        Zlib2.prototype.flush = function(sync) {
          Deflate.prototype.flush.call(this, sync);
        };
        return Zlib2;
      })();
      exports.Zlib = Zlib;
      var AsyncZlib = /* @__PURE__ */ (function() {
        function AsyncZlib2(opts, cb) {
          astrmify([
            bDflt,
            zle,
            function() {
              return [astrm, Deflate, Zlib];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Zlib(ev.data);
            onmessage = astrm(strm);
          }, 10, 1);
        }
        return AsyncZlib2;
      })();
      exports.AsyncZlib = AsyncZlib;
      function zlib(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bDflt,
          zle,
          function() {
            return [zlibSync];
          }
        ], function(ev) {
          return pbf(zlibSync(ev.data[0], ev.data[1]));
        }, 4, cb);
      }
      function zlibSync(data, opts) {
        if (!opts)
          opts = {};
        var a = adler();
        a.p(data);
        var d = dopt(data, opts, opts.dictionary ? 6 : 2, 4);
        return zlh(d, opts), wbytes(d, d.length - 4, a.d()), d;
      }
      var Unzlib = /* @__PURE__ */ (function() {
        function Unzlib2(opts, cb) {
          Inflate.call(this, opts, cb);
          this.v = opts && opts.dictionary ? 2 : 1;
        }
        Unzlib2.prototype.push = function(chunk, final) {
          Inflate.prototype.e.call(this, chunk);
          if (this.v) {
            if (this.p.length < 6 && !final)
              return;
            this.p = this.p.subarray(zls(this.p, this.v - 1)), this.v = 0;
          }
          if (final) {
            if (this.p.length < 4)
              err(6, "invalid zlib data");
            this.p = this.p.subarray(0, -4);
          }
          Inflate.prototype.c.call(this, final);
        };
        return Unzlib2;
      })();
      exports.Unzlib = Unzlib;
      var AsyncUnzlib = /* @__PURE__ */ (function() {
        function AsyncUnzlib2(opts, cb) {
          astrmify([
            bInflt,
            zule,
            function() {
              return [astrm, Inflate, Unzlib];
            }
          ], this, StrmOpt.call(this, opts, cb), function(ev) {
            var strm = new Unzlib(ev.data);
            onmessage = astrm(strm);
          }, 11, 0);
        }
        return AsyncUnzlib2;
      })();
      exports.AsyncUnzlib = AsyncUnzlib;
      function unzlib(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return cbify(data, opts, [
          bInflt,
          zule,
          function() {
            return [unzlibSync];
          }
        ], function(ev) {
          return pbf(unzlibSync(ev.data[0], gopt(ev.data[1])));
        }, 5, cb);
      }
      function unzlibSync(data, opts) {
        return inflt(data.subarray(zls(data, opts && opts.dictionary), -4), { i: 2 }, opts && opts.out, opts && opts.dictionary);
      }
      var Decompress = /* @__PURE__ */ (function() {
        function Decompress2(opts, cb) {
          this.o = StrmOpt.call(this, opts, cb) || {};
          this.G = Gunzip;
          this.I = Inflate;
          this.Z = Unzlib;
        }
        Decompress2.prototype.i = function() {
          var _this = this;
          this.s.ondata = function(dat, final) {
            _this.ondata(dat, final);
          };
        };
        Decompress2.prototype.push = function(chunk, final) {
          if (!this.ondata)
            err(5);
          if (!this.s) {
            if (this.p && this.p.length) {
              var n = new u8(this.p.length + chunk.length);
              n.set(this.p), n.set(chunk, this.p.length);
            } else
              this.p = chunk;
            if (this.p.length > 2) {
              this.s = this.p[0] == 31 && this.p[1] == 139 && this.p[2] == 8 ? new this.G(this.o) : (this.p[0] & 15) != 8 || this.p[0] >> 4 > 7 || (this.p[0] << 8 | this.p[1]) % 31 ? new this.I(this.o) : new this.Z(this.o);
              this.i();
              this.s.push(this.p, final);
              this.p = null;
            }
          } else
            this.s.push(chunk, final);
        };
        return Decompress2;
      })();
      exports.Decompress = Decompress;
      var AsyncDecompress = /* @__PURE__ */ (function() {
        function AsyncDecompress2(opts, cb) {
          Decompress.call(this, opts, cb);
          this.queuedSize = 0;
          this.G = AsyncGunzip;
          this.I = AsyncInflate;
          this.Z = AsyncUnzlib;
        }
        AsyncDecompress2.prototype.i = function() {
          var _this = this;
          this.s.ondata = function(err2, dat, final) {
            _this.ondata(err2, dat, final);
          };
          this.s.ondrain = function(size) {
            _this.queuedSize -= size;
            if (_this.ondrain)
              _this.ondrain(size);
          };
        };
        AsyncDecompress2.prototype.push = function(chunk, final) {
          this.queuedSize += chunk.length;
          Decompress.prototype.push.call(this, chunk, final);
        };
        return AsyncDecompress2;
      })();
      exports.AsyncDecompress = AsyncDecompress;
      function decompress(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        return data[0] == 31 && data[1] == 139 && data[2] == 8 ? gunzip(data, opts, cb) : (data[0] & 15) != 8 || data[0] >> 4 > 7 || (data[0] << 8 | data[1]) % 31 ? inflate(data, opts, cb) : unzlib(data, opts, cb);
      }
      function decompressSync(data, opts) {
        return data[0] == 31 && data[1] == 139 && data[2] == 8 ? gunzipSync(data, opts) : (data[0] & 15) != 8 || data[0] >> 4 > 7 || (data[0] << 8 | data[1]) % 31 ? inflateSync(data, opts) : unzlibSync(data, opts);
      }
      var fltn = function(d, p, t, o) {
        for (var k in d) {
          var val = d[k], n = p + k, op = o;
          if (Array.isArray(val))
            op = mrg(o, val[1]), val = val[0];
          if (ArrayBuffer.isView(val))
            t[n] = [val, op];
          else {
            t[n += "/"] = [new u8(0), op];
            fltn(val, n, t, o);
          }
        }
      };
      var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
      var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
      var tds = 0;
      try {
        td.decode(et, { stream: true });
        tds = 1;
      } catch (e) {
      }
      var dutf8 = function(d) {
        for (var r = "", i2 = 0; ; ) {
          var c = d[i2++];
          var eb = (c > 127) + (c > 223) + (c > 239);
          if (i2 + eb > d.length)
            return { s: r, r: slc(d, i2 - 1) };
          if (!eb)
            r += String.fromCharCode(c);
          else if (eb == 3) {
            c = ((c & 15) << 18 | (d[i2++] & 63) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
          } else if (eb & 1)
            r += String.fromCharCode((c & 31) << 6 | d[i2++] & 63);
          else
            r += String.fromCharCode((c & 15) << 12 | (d[i2++] & 63) << 6 | d[i2++] & 63);
        }
      };
      var DecodeUTF8 = /* @__PURE__ */ (function() {
        function DecodeUTF82(cb) {
          this.ondata = cb;
          if (tds)
            this.t = new TextDecoder();
          else
            this.p = et;
        }
        DecodeUTF82.prototype.push = function(chunk, final) {
          if (!this.ondata)
            err(5);
          final = !!final;
          if (this.t) {
            this.ondata(this.t.decode(chunk, { stream: true }), final);
            if (final) {
              if (this.t.decode().length)
                err(8);
              this.t = null;
            }
            return;
          }
          if (!this.p)
            err(4);
          var dat = new u8(this.p.length + chunk.length);
          dat.set(this.p);
          dat.set(chunk, this.p.length);
          var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
          if (final) {
            if (r.length)
              err(8);
            this.p = null;
          } else
            this.p = r;
          this.ondata(s, final);
        };
        return DecodeUTF82;
      })();
      exports.DecodeUTF8 = DecodeUTF8;
      var EncodeUTF8 = /* @__PURE__ */ (function() {
        function EncodeUTF82(cb) {
          this.ondata = cb;
        }
        EncodeUTF82.prototype.push = function(chunk, final) {
          if (!this.ondata)
            err(5);
          if (this.d)
            err(4);
          this.ondata(strToU8(chunk), this.d = final || false);
        };
        return EncodeUTF82;
      })();
      exports.EncodeUTF8 = EncodeUTF8;
      function strToU8(str, latin1) {
        if (latin1) {
          var ar_1 = new u8(str.length);
          for (var i2 = 0; i2 < str.length; ++i2)
            ar_1[i2] = str.charCodeAt(i2);
          return ar_1;
        }
        if (te)
          return te.encode(str);
        var l = str.length;
        var ar = new u8(str.length + (str.length >> 1));
        var ai = 0;
        var w = function(v) {
          ar[ai++] = v;
        };
        for (var i2 = 0; i2 < l; ++i2) {
          if (ai + 5 > ar.length) {
            var n = new u8(ai + 8 + (l - i2 << 1));
            n.set(ar);
            ar = n;
          }
          var c = str.charCodeAt(i2);
          if (c < 128 || latin1)
            w(c);
          else if (c < 2048)
            w(192 | c >> 6), w(128 | c & 63);
          else if (c > 55295 && c < 57344)
            c = 65536 + (c & 1023 << 10) | str.charCodeAt(++i2) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
          else
            w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
        }
        return slc(ar, 0, ai);
      }
      function strFromU8(dat, latin1) {
        if (latin1) {
          var r = "";
          for (var i2 = 0; i2 < dat.length; i2 += 16384)
            r += String.fromCharCode.apply(null, dat.subarray(i2, i2 + 16384));
          return r;
        } else if (td) {
          return td.decode(dat);
        } else {
          var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
          if (r.length)
            err(8);
          return s;
        }
      }
      var dbf = function(l) {
        return l == 1 ? 3 : l < 6 ? 2 : l == 9 ? 1 : 0;
      };
      var slzh = function(d, b) {
        return b + 30 + b2(d, b + 26) + b2(d, b + 28);
      };
      var zh = function(d, b, z) {
        var fnl = b2(d, b + 28), efl = b2(d, b + 30), fn = strFromU8(d.subarray(b + 46, b + 46 + fnl), !(b2(d, b + 8) & 2048)), es = b + 46 + fnl;
        var _a2 = z64hs(d, es, efl, z, b4(d, b + 20), b4(d, b + 24), b4(d, b + 42)), sc = _a2[0], su = _a2[1], off = _a2[2];
        return [b2(d, b + 10), sc, su, fn, es + efl + b2(d, b + 32), off];
      };
      var z64hs = function(d, b, l, z, sc, su, off) {
        var nsc = sc == 4294967295, nsu = su == 4294967295, noff = off == 4294967295, e = b + l;
        var nf = nsc + nsu + noff;
        if (z && nf) {
          for (; b + 4 < e; b += 4 + b2(d, b + 2)) {
            if (b2(d, b) == 1) {
              return [
                nsc ? b8(d, b + 4 + 8 * nsu) : sc,
                nsu ? b8(d, b + 4) : su,
                noff ? b8(d, b + 4 + 8 * (nsu + nsc)) : off,
                1
              ];
            }
          }
          if (z < 2)
            err(13);
        }
        return [sc, su, off, 0];
      };
      var exfl = function(ex) {
        var le = 0;
        if (ex) {
          for (var k in ex) {
            var l = ex[k].length;
            if (l > 65535)
              err(9);
            le += l + 4;
          }
        }
        return le;
      };
      var wzh = function(d, b, f, fn, u, c, ce, co) {
        var fl2 = fn.length, ex = f.extra, col = co && co.length;
        var exl = exfl(ex);
        wbytes(d, b, ce != null ? 33639248 : 67324752), b += 4;
        if (ce != null)
          d[b++] = 20, d[b++] = f.os;
        d[b] = 20, b += 2;
        d[b++] = f.flag << 1 | (c < 0 && 8), d[b++] = u && 8;
        d[b++] = f.compression & 255, d[b++] = f.compression >> 8;
        var dt = new Date(f.mtime == null ? Date.now() : f.mtime), y = dt.getFullYear() - 1980;
        if (y < 0 || y > 119)
          err(10);
        wbytes(d, b, y << 25 | dt.getMonth() + 1 << 21 | dt.getDate() << 16 | dt.getHours() << 11 | dt.getMinutes() << 5 | dt.getSeconds() >> 1), b += 4;
        if (c != -1) {
          wbytes(d, b, f.crc);
          wbytes(d, b + 4, c < 0 ? -c - 2 : c);
          wbytes(d, b + 8, f.size);
        }
        wbytes(d, b + 12, fl2);
        wbytes(d, b + 14, exl), b += 16;
        if (ce != null) {
          wbytes(d, b, col);
          wbytes(d, b + 6, f.attrs);
          wbytes(d, b + 10, ce), b += 14;
        }
        d.set(fn, b);
        b += fl2;
        if (exl) {
          for (var k in ex) {
            var exf = ex[k], l = exf.length;
            wbytes(d, b, +k);
            wbytes(d, b + 2, l);
            d.set(exf, b + 4), b += 4 + l;
          }
        }
        if (col)
          d.set(co, b), b += col;
        return b;
      };
      var wzf = function(o, b, c, d, e) {
        wbytes(o, b, 101010256);
        wbytes(o, b + 8, c);
        wbytes(o, b + 10, c);
        wbytes(o, b + 12, d);
        wbytes(o, b + 16, e);
      };
      var ZipPassThrough = /* @__PURE__ */ (function() {
        function ZipPassThrough2(filename) {
          this.filename = filename;
          this.c = crc();
          this.size = 0;
          this.compression = 0;
        }
        ZipPassThrough2.prototype.process = function(chunk, final) {
          this.ondata(null, chunk, final);
        };
        ZipPassThrough2.prototype.push = function(chunk, final) {
          if (!this.ondata)
            err(5);
          this.c.p(chunk);
          this.size += chunk.length;
          if (final)
            this.crc = this.c.d();
          this.process(chunk, final || false);
        };
        return ZipPassThrough2;
      })();
      exports.ZipPassThrough = ZipPassThrough;
      var ZipDeflate = /* @__PURE__ */ (function() {
        function ZipDeflate2(filename, opts) {
          var _this = this;
          if (!opts)
            opts = {};
          ZipPassThrough.call(this, filename);
          this.d = new Deflate(opts, function(dat, final) {
            _this.ondata(null, dat, final);
          });
          this.compression = 8;
          this.flag = dbf(opts.level);
        }
        ZipDeflate2.prototype.process = function(chunk, final) {
          try {
            this.d.push(chunk, final);
          } catch (e) {
            this.ondata(e, null, final);
          }
        };
        ZipDeflate2.prototype.push = function(chunk, final) {
          ZipPassThrough.prototype.push.call(this, chunk, final);
        };
        return ZipDeflate2;
      })();
      exports.ZipDeflate = ZipDeflate;
      var AsyncZipDeflate = /* @__PURE__ */ (function() {
        function AsyncZipDeflate2(filename, opts) {
          var _this = this;
          if (!opts)
            opts = {};
          ZipPassThrough.call(this, filename);
          this.d = new AsyncDeflate(opts, function(err2, dat, final) {
            _this.ondata(err2, dat, final);
          });
          this.compression = 8;
          this.flag = dbf(opts.level);
          this.terminate = this.d.terminate;
        }
        AsyncZipDeflate2.prototype.process = function(chunk, final) {
          this.d.push(chunk, final);
        };
        AsyncZipDeflate2.prototype.push = function(chunk, final) {
          ZipPassThrough.prototype.push.call(this, chunk, final);
        };
        return AsyncZipDeflate2;
      })();
      exports.AsyncZipDeflate = AsyncZipDeflate;
      var Zip = /* @__PURE__ */ (function() {
        function Zip2(cb) {
          this.ondata = cb;
          this.u = [];
          this.d = 1;
        }
        Zip2.prototype.add = function(file) {
          var _this = this;
          if (!this.ondata)
            err(5);
          if (this.d & 2)
            this.ondata(err(4 + (this.d & 1) * 8, 0, 1), null, false);
          else {
            var f = strToU8(file.filename), fl_1 = f.length;
            var com = file.comment, o = com && strToU8(com);
            var u = fl_1 != file.filename.length || o && com.length != o.length;
            var hl_1 = fl_1 + exfl(file.extra) + 30;
            if (fl_1 > 65535)
              this.ondata(err(11, 0, 1), null, false);
            var header = new u8(hl_1);
            wzh(header, 0, file, f, u, -1);
            var chks_1 = [header];
            var pAll_1 = function() {
              for (var _i = 0, chks_2 = chks_1; _i < chks_2.length; _i++) {
                var chk = chks_2[_i];
                _this.ondata(null, chk, false);
              }
              chks_1 = [];
            };
            var tr_1 = this.d;
            this.d = 0;
            var ind_1 = this.u.length;
            var uf_1 = mrg(file, {
              f,
              u,
              o,
              t: function() {
                if (file.terminate)
                  file.terminate();
              },
              r: function() {
                pAll_1();
                if (tr_1) {
                  var nxt = _this.u[ind_1 + 1];
                  if (nxt)
                    nxt.r();
                  else
                    _this.d = 1;
                }
                tr_1 = 1;
              }
            });
            var cl_1 = 0;
            file.ondata = function(err2, dat, final) {
              if (err2) {
                _this.ondata(err2, dat, final);
                _this.terminate();
              } else {
                cl_1 += dat.length;
                chks_1.push(dat);
                if (final) {
                  var dd = new u8(16);
                  wbytes(dd, 0, 134695760);
                  wbytes(dd, 4, file.crc);
                  wbytes(dd, 8, cl_1);
                  wbytes(dd, 12, file.size);
                  chks_1.push(dd);
                  uf_1.c = cl_1, uf_1.b = hl_1 + cl_1 + 16, uf_1.crc = file.crc, uf_1.size = file.size;
                  if (tr_1)
                    uf_1.r();
                  tr_1 = 1;
                } else if (tr_1)
                  pAll_1();
              }
            };
            this.u.push(uf_1);
          }
        };
        Zip2.prototype.end = function() {
          var _this = this;
          if (this.d & 2) {
            this.ondata(err(4 + (this.d & 1) * 8, 0, 1), null, true);
            return;
          }
          if (this.d)
            this.e();
          else
            this.u.push({
              r: function() {
                if (!(_this.d & 1))
                  return;
                _this.u.splice(-1, 1);
                _this.e();
              },
              t: function() {
              }
            });
          this.d = 3;
        };
        Zip2.prototype.e = function() {
          var bt = 0, l = 0, tl = 0;
          for (var _i = 0, _a2 = this.u; _i < _a2.length; _i++) {
            var f = _a2[_i];
            tl += 46 + f.f.length + exfl(f.extra) + (f.o ? f.o.length : 0);
          }
          var out = new u8(tl + 22);
          for (var _b2 = 0, _c = this.u; _b2 < _c.length; _b2++) {
            var f = _c[_b2];
            wzh(out, bt, f, f.f, f.u, -f.c - 2, l, f.o);
            bt += 46 + f.f.length + exfl(f.extra) + (f.o ? f.o.length : 0), l += f.b;
          }
          wzf(out, bt, this.u.length, tl, l);
          this.ondata(null, out, true);
          this.d = 2;
        };
        Zip2.prototype.terminate = function() {
          for (var _i = 0, _a2 = this.u; _i < _a2.length; _i++) {
            var f = _a2[_i];
            f.t();
          }
          this.d = 2;
        };
        return Zip2;
      })();
      exports.Zip = Zip;
      function zip(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        var r = {};
        fltn(data, "", r, opts);
        var k = Object.keys(r);
        var lft = k.length, o = 0, tot = 0;
        var slft = lft, files = new Array(lft);
        var term = [];
        var tAll = function() {
          for (var i3 = 0; i3 < term.length; ++i3)
            term[i3]();
        };
        var cbd = function(a, b) {
          mt(function() {
            cb(a, b);
          });
        };
        mt(function() {
          cbd = cb;
        });
        var cbf = function() {
          var out = new u8(tot + 22), oe = o, cdl = tot - o;
          tot = 0;
          for (var i3 = 0; i3 < slft; ++i3) {
            var f = files[i3];
            try {
              var l = f.c.length;
              wzh(out, tot, f, f.f, f.u, l);
              var badd = 30 + f.f.length + exfl(f.extra);
              var loc = tot + badd;
              out.set(f.c, loc);
              wzh(out, o, f, f.f, f.u, l, tot, f.m), o += 16 + badd + (f.m ? f.m.length : 0), tot = loc + l;
            } catch (e) {
              return cbd(e, null);
            }
          }
          wzf(out, o, files.length, cdl, oe);
          cbd(null, out);
        };
        if (!lft)
          cbf();
        var _loop_1 = function(i3) {
          var fn = k[i3];
          var _a2 = r[fn], file = _a2[0], p = _a2[1];
          var c = crc(), size = file.length;
          c.p(file);
          var f = strToU8(fn), s = f.length;
          var com = p.comment, m = com && strToU8(com), ms = m && m.length;
          var exl = exfl(p.extra);
          var compression = p.level == 0 ? 0 : 8;
          var cbl = function(e, d) {
            if (e) {
              tAll();
              cbd(e, null);
            } else {
              var l = d.length;
              files[i3] = mrg(p, {
                size,
                crc: c.d(),
                c: d,
                f,
                m,
                u: s != fn.length || m && com.length != ms,
                compression
              });
              o += 30 + s + exl + l;
              tot += 76 + 2 * (s + exl) + (ms || 0) + l;
              if (!--lft)
                cbf();
            }
          };
          if (s > 65535)
            cbl(err(11, 0, 1), null);
          if (!compression)
            cbl(null, file);
          else if (size < 16e4) {
            try {
              cbl(null, deflateSync(file, p));
            } catch (e) {
              cbl(e, null);
            }
          } else
            term.push(deflate(file, p, cbl));
        };
        for (var i2 = 0; i2 < slft; ++i2) {
          _loop_1(i2);
        }
        return tAll;
      }
      function zipSync(data, opts) {
        if (!opts)
          opts = {};
        var r = {};
        var files = [];
        fltn(data, "", r, opts);
        var o = 0;
        var tot = 0;
        for (var fn in r) {
          var _a2 = r[fn], file = _a2[0], p = _a2[1];
          var compression = p.level == 0 ? 0 : 8;
          var f = strToU8(fn), s = f.length;
          var com = p.comment, m = com && strToU8(com), ms = m && m.length;
          var exl = exfl(p.extra);
          if (s > 65535)
            err(11);
          var d = compression ? deflateSync(file, p) : file, l = d.length;
          var c = crc();
          c.p(file);
          files.push(mrg(p, {
            size: file.length,
            crc: c.d(),
            c: d,
            f,
            m,
            u: s != fn.length || m && com.length != ms,
            o,
            compression
          }));
          o += 30 + s + exl + l;
          tot += 76 + 2 * (s + exl) + (ms || 0) + l;
        }
        var out = new u8(tot + 22), oe = o, cdl = tot - o;
        for (var i2 = 0; i2 < files.length; ++i2) {
          var f = files[i2];
          wzh(out, f.o, f, f.f, f.u, f.c.length);
          var badd = 30 + f.f.length + exfl(f.extra);
          out.set(f.c, f.o + badd);
          wzh(out, o, f, f.f, f.u, f.c.length, f.o, f.m), o += 16 + badd + (f.m ? f.m.length : 0);
        }
        wzf(out, o, files.length, cdl, oe);
        return out;
      }
      var UnzipPassThrough = /* @__PURE__ */ (function() {
        function UnzipPassThrough2() {
        }
        UnzipPassThrough2.prototype.push = function(chunk, final) {
          this.ondata(null, chunk, final);
        };
        UnzipPassThrough2.compression = 0;
        return UnzipPassThrough2;
      })();
      exports.UnzipPassThrough = UnzipPassThrough;
      var UnzipInflate = /* @__PURE__ */ (function() {
        function UnzipInflate2() {
          var _this = this;
          this.i = new Inflate(function(dat, final) {
            _this.ondata(null, dat, final);
          });
        }
        UnzipInflate2.prototype.push = function(chunk, final) {
          try {
            this.i.push(chunk, final);
          } catch (e) {
            this.ondata(e, null, final);
          }
        };
        UnzipInflate2.compression = 8;
        return UnzipInflate2;
      })();
      exports.UnzipInflate = UnzipInflate;
      var AsyncUnzipInflate = /* @__PURE__ */ (function() {
        function AsyncUnzipInflate2(_, sz) {
          var _this = this;
          if (sz < 32e4) {
            this.i = new Inflate(function(dat, final) {
              _this.ondata(null, dat, final);
            });
          } else {
            this.i = new AsyncInflate(function(err2, dat, final) {
              _this.ondata(err2, dat, final);
            });
            this.terminate = this.i.terminate;
          }
        }
        AsyncUnzipInflate2.prototype.push = function(chunk, final) {
          if (this.i.terminate)
            chunk = slc(chunk, 0);
          this.i.push(chunk, final);
        };
        AsyncUnzipInflate2.compression = 8;
        return AsyncUnzipInflate2;
      })();
      exports.AsyncUnzipInflate = AsyncUnzipInflate;
      var Unzip = /* @__PURE__ */ (function() {
        function Unzip2(cb) {
          this.onfile = cb;
          this.k = [];
          this.o = {
            0: UnzipPassThrough
          };
          this.p = et;
        }
        Unzip2.prototype.push = function(chunk, final) {
          var _this = this;
          if (!this.onfile)
            err(5);
          if (!this.p)
            err(4);
          if (this.c > 0) {
            var len = Math.min(this.c, chunk.length);
            var toAdd = chunk.subarray(0, len);
            this.c -= len;
            if (this.d)
              this.d.push(toAdd, !this.c);
            else
              this.k[0].push(toAdd);
            chunk = chunk.subarray(len);
            if (chunk.length)
              return this.push(chunk, final);
          } else {
            var f = 0, i2 = 0, is = void 0, buf = void 0;
            if (!this.p.length)
              buf = chunk;
            else if (!chunk.length)
              buf = this.p;
            else {
              buf = new u8(this.p.length + chunk.length);
              buf.set(this.p), buf.set(chunk, this.p.length);
            }
            var l = buf.length, oc = this.c, add = oc && this.d;
            var _loop_2 = function() {
              var sig = b4(buf, i2);
              if (sig == 67324752) {
                f = 1, is = i2;
                this_1.d = null;
                this_1.c = 0;
                var bf = b2(buf, i2 + 6), cmp_1 = b2(buf, i2 + 8), u = bf & 2048, dd = bf & 8, fnl = b2(buf, i2 + 26), es = b2(buf, i2 + 28);
                if (l > i2 + 30 + fnl + es) {
                  var chks_3 = [];
                  this_1.k.unshift(chks_3);
                  f = 2;
                  var lsc = b4(buf, i2 + 18), lsu = b4(buf, i2 + 22);
                  var fn_1 = strFromU8(buf.subarray(i2 + 30, i2 += 30 + fnl), !u);
                  var _a2 = z64hs(buf, i2, es, 2, lsc, lsu, 0), sc_1 = _a2[0], su_1 = _a2[1], z64 = _a2[3];
                  if (dd)
                    sc_1 = -1 - z64;
                  i2 += es;
                  this_1.c = sc_1;
                  var d_1;
                  var file_1 = {
                    name: fn_1,
                    compression: cmp_1,
                    start: function() {
                      if (!file_1.ondata)
                        err(5);
                      if (!sc_1)
                        file_1.ondata(null, et, true);
                      else {
                        var ctr = _this.o[cmp_1];
                        if (!ctr)
                          file_1.ondata(err(14, "unknown compression type " + cmp_1, 1), null, false);
                        d_1 = sc_1 < 0 ? new ctr(fn_1) : new ctr(fn_1, sc_1, su_1);
                        d_1.ondata = function(err2, dat3, final2) {
                          file_1.ondata(err2, dat3, final2);
                        };
                        for (var _i = 0, chks_4 = chks_3; _i < chks_4.length; _i++) {
                          var dat2 = chks_4[_i];
                          d_1.push(dat2, false);
                        }
                        if (_this.k[0] == chks_3 && _this.c)
                          _this.d = d_1;
                        else
                          d_1.push(et, true);
                      }
                    },
                    terminate: function() {
                      if (d_1 && d_1.terminate)
                        d_1.terminate();
                    }
                  };
                  if (sc_1 >= 0)
                    file_1.size = sc_1, file_1.originalSize = su_1;
                  this_1.onfile(file_1);
                }
                return "break";
              } else if (oc) {
                if (sig == 134695760) {
                  is = i2 += 12 + (oc == -2 && 8), f = 3, this_1.c = 0;
                  return "break";
                } else if (sig == 33639248) {
                  is = i2 -= 4, f = 3, this_1.c = 0;
                  return "break";
                }
              }
            };
            var this_1 = this;
            for (; i2 < l - 4; ++i2) {
              var state_1 = _loop_2();
              if (state_1 === "break")
                break;
            }
            this.p = et;
            if (oc < 0) {
              var dat = f ? buf.subarray(0, is - 12 - (oc == -2 && 8) - (b4(buf, is - 16) == 134695760 && 4)) : buf.subarray(0, i2);
              if (add)
                add.push(dat, !!f);
              else
                this.k[+(f == 2)].push(dat);
            }
            if (f & 2)
              return this.push(buf.subarray(i2), final);
            this.p = buf.subarray(i2);
          }
          if (final) {
            if (this.c)
              err(13);
            this.p = null;
          }
        };
        Unzip2.prototype.register = function(decoder) {
          this.o[decoder.compression] = decoder;
        };
        return Unzip2;
      })();
      exports.Unzip = Unzip;
      var mt = typeof queueMicrotask == "function" ? queueMicrotask : typeof setTimeout == "function" ? setTimeout : function(fn) {
        fn();
      };
      function unzip(data, opts, cb) {
        if (!cb)
          cb = opts, opts = {};
        if (typeof cb != "function")
          err(7);
        var term = [];
        var tAll = function() {
          for (var i3 = 0; i3 < term.length; ++i3)
            term[i3]();
        };
        var files = {};
        var cbd = function(a, b) {
          mt(function() {
            cb(a, b);
          });
        };
        mt(function() {
          cbd = cb;
        });
        var e = data.length - 22;
        for (; b4(data, e) != 101010256; --e) {
          if (!e || data.length - e > 65558) {
            cbd(err(13, 0, 1), null);
            return tAll;
          }
        }
        ;
        var lft = b2(data, e + 8);
        if (lft) {
          var c = lft;
          var o = b4(data, e + 16);
          var z = b4(data, e - 20) == 117853008;
          if (z) {
            var ze = b4(data, e - 12);
            z = b4(data, ze) == 101075792;
            if (z) {
              c = lft = b4(data, ze + 32);
              o = b4(data, ze + 48);
            }
          }
          var fltr = opts && opts.filter;
          var _loop_3 = function(i3) {
            var _a2 = zh(data, o, z), c_1 = _a2[0], sc = _a2[1], su = _a2[2], fn = _a2[3], no = _a2[4], off = _a2[5], b = slzh(data, off);
            o = no;
            var cbl = function(e2, d) {
              if (e2) {
                tAll();
                cbd(e2, null);
              } else {
                if (d)
                  files[fn] = d;
                if (!--lft)
                  cbd(null, files);
              }
            };
            if (!fltr || fltr({
              name: fn,
              size: sc,
              originalSize: su,
              compression: c_1
            })) {
              if (!c_1)
                cbl(null, slc(data, b, b + sc));
              else if (c_1 == 8) {
                var infl = data.subarray(b, b + sc);
                if (su < 524288 || sc > 0.8 * su) {
                  try {
                    cbl(null, inflateSync(infl, { out: new u8(su) }));
                  } catch (e2) {
                    cbl(e2, null);
                  }
                } else
                  term.push(inflate(infl, { size: su }, cbl));
              } else
                cbl(err(14, "unknown compression type " + c_1, 1), null);
            } else
              cbl(null, null);
          };
          for (var i2 = 0; i2 < c; ++i2) {
            _loop_3(i2);
          }
        } else
          cbd(null, {});
        return tAll;
      }
      function unzipSync(data, opts) {
        var files = {};
        var e = data.length - 22;
        for (; b4(data, e) != 101010256; --e) {
          if (!e || data.length - e > 65558)
            err(13);
        }
        ;
        var c = b2(data, e + 8);
        if (!c)
          return {};
        var o = b4(data, e + 16);
        var z = b4(data, e - 20) == 117853008;
        if (z) {
          var ze = b4(data, e - 12);
          z = b4(data, ze) == 101075792;
          if (z) {
            c = b4(data, ze + 32);
            o = b4(data, ze + 48);
          }
        }
        var fltr = opts && opts.filter;
        for (var i2 = 0; i2 < c; ++i2) {
          var _a2 = zh(data, o, z), c_2 = _a2[0], sc = _a2[1], su = _a2[2], fn = _a2[3], no = _a2[4], off = _a2[5], b = slzh(data, off);
          o = no;
          if (!fltr || fltr({
            name: fn,
            size: sc,
            originalSize: su,
            compression: c_2
          })) {
            if (!c_2)
              files[fn] = slc(data, b, b + sc);
            else if (c_2 == 8)
              files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) });
            else
              err(14, "unknown compression type " + c_2);
          }
        }
        return files;
      }
    }
  });

  // entry.js
  var require_entry = __commonJS({
    "entry.js"(exports, module) {
      var solve = require_solve();
      var geo = require_geometry();
      var schema = require_schema();
      var terms = require_terms();
      var compare = require_compare();
      var parseCad = require_cad();
      var parseBook = require_designBook();
      var { readRequirement } = require_reqcore();
      var fflate = require_lib();
      var BUILTIN_TEXT = '\u9644\u4EF6\u4E00\n\n\u7B2C\u5341\u4E5D\u5C4A"\u5947\u601D\u5999\u60F3"\u7ED3\u6784\u8BBE\u8BA1\u7ADE\u8D5B\u8D5B\u9898\n\u6A2A\u62C5\u53D7\u540A\u6302\u8377\u8F7D\u4F5C\u7528\u7684\u8F93\u7535\u5854\u7ED3\u6784\u8BBE\u8BA1\n\n\u4E00\u3001\u8D5B\u9898\u80CC\u666F\n\n\u8F93\u7535\u5854\u662F\u5178\u578B\u7684\u9AD8\u8038\u94A2\u7ED3\u6784\uFF0C\u5176\u4F5C\u7528\u662F\u628A\u5BFC\u7EBF\u67B6\u7A7A\uFF0C\u5B9E\u73B0\u8FDC\u8DDD\u79BB\u7535\u529B\u4F20\u8F93\u3002\u5982\u56FE1\u6240\u793A\u4E3A\u5178\u578B\u7684\u8F93\u7535\u5854\u7ED3\u6784\u5F62\u5F0F\uFF0C\u4E3B\u8981\u7531\u5854\u8EAB\u548C\u6A2A\u62C5\u7EC4\u6210\u3002\u8F93\u7535\u5854\u53EF\u4EE5\u5206\u4E3A\u76F4\u7EBF\u5854\uFF08\u56FE2\uFF09\u548C\u8010\u5F20\u5854\uFF08\u56FE3\uFF09\uFF0C\u5176\u4E2D\u524D\u8005\u7684\u6A2A\u62C5\u5728\u5BFC\u7EBF\u60AC\u6302\u70B9\u53D7\u5230\u7AD6\u76F4\u5411\u4E0B\u7684\u8377\u8F7D\u4F5C\u7528\uFF0C\u540E\u8005\u7684\u6A2A\u62C5\u5728\u5BFC\u7EBF\u60AC\u6302\u70B9\u53D7\u5230\u8F83\u5927\u7684\u6C34\u5E73\u8377\u8F7D\u4F5C\u7528\u3002\u6B64\u6B21\u6BD4\u8D5B\u57FA\u4E8E\u76F4\u7EBF\u5854\u80CC\u666F\u5236\u4F5C\u7ED3\u6784\u6A21\u578B\uFF0C\u8003\u8651\u5747\u5300\u6302\u8F7D\u5DE5\u51B5\u548C\u4E0D\u5747\u5300\u6302\u8F7D\u5DE5\u51B5\u8FDB\u884C\u52A0\u8F7D\uFF0C\u4E3B\u8981\u8003\u67E5\u5B66\u751F\u5BF9\u7ED3\u6784\u4F53\u7CFB\u7684\u5408\u7406\u8BBE\u8BA1\u4E0E\u624B\u5DE5\u5236\u4F5C\uFF0C\u953B\u70BC\u5B66\u751F\u7684\u7ED3\u6784\u6982\u5FF5\u4F53\u7CFB\u601D\u7EF4\u548C\u52A8\u624B\u80FD\u529B\uFF0C\u4E5F\u4E3A\u5927\u5B66\u751F\u7ED3\u6784\u7ADE\u8D5B\u7684\u7701\u8D5B\u3001\u56FD\u8D5B\u5960\u5B9A\u57FA\u7840\u3002\n\n\u4E8C\u3001\u603B\u4F53\u6A21\u578B\n\n\u6A21\u578B\u5236\u4F5C\u533A\u57DF\u5982\u56FE4\u6240\u793A\uFF0C\u5305\u62EC\u5854\u8EAB\uFF08\u9EC4\u8272\u533A\u57DF\uFF09\u548C\u6A2A\u62C5\uFF08\u7EFF\u8272\u533A\u57DF\uFF09\u4E24\u90E8\u5206\u3002\u6A21\u578B\u6302\u8F7D\u72B6\u6001\u5982\u56FE5\u6240\u793A\uFF0C\u6302\u8F7D\u70B9\u4F4D\u4E8E\u6A2A\u62C5\u7AEF\u90E8\uFF0C\u5177\u4F53\u52A0\u8F7D\u65F6\uFF0C\u5728\u6A2A\u62C5\u7AEF\u90E8\u7CFB\u4E00\u6839\u7EC6\u7EF3\uFF0C\u5E76\u5C06\u7EF3\u7559\u6210\u73AF\uFF0C\u518D\u5C06\u781D\u7801\u76D8\u6302\u94A9\u6302\u5728\u7EC6\u7EF3\u73AF\u4E0A\u3002\u6A21\u578B\u5236\u4F5C\u533A\u57DF\u5C3A\u5BF8\u5982\u56FE6\uFF5E8\u6240\u793A\u3002\n\n\u6A21\u578B\u5236\u4F5C\u6CE8\u610F\u4E8B\u9879\uFF1A\n\n\uFF081\uFF09\u5854\u8EAB\u7684\u9AD8\u5EA6600mm\uFF0C\u5E95\u9762\u4E3A200\xD7200mm\u7684\u6B63\u65B9\u5F62\uFF0C\u9876\u9762\u4E3A50\xD750mm\u7684\u6B63\u65B9\u5F62\uFF0C\u6700\u7EC8\u6A21\u578B\u7684\u5854\u8EAB\u5916\u8F6E\u5ED3\u7EBF\u4E0D\u5F97\u5927\u4E8E\u9EC4\u8272\u533A\u57DF\uFF08\u53EF\u7565\u5FAE\u538B\u7EBF\uFF0C\u8D8510mm\u4EE5\u5185\u4E0D\u8BA1\u8FDD\u89C4\uFF09\u3002\n\n\uFF082\uFF09\u6A2A\u62C5\u6C34\u5E73\u65B9\u5411\u603B\u957F\u4E3A500mm\uFF0C\u6A2A\u62C5\u5E95\u90E8\u8DDD\u79BB\u5730\u9762400mm\uFF0C\u6A2A\u62C5\u9AD8\u5EA685mm\uFF0C\u6700\u7EC8\u6A21\u578B\u7684\u6A2A\u62C5\u5916\u8F6E\u5ED3\u7EBF\u4E0D\u5F97\u5927\u4E8E\u7EFF\u8272\u533A\u57DF\uFF08\u53EF\u7565\u5FAE\u538B\u7EBF\uFF0C\u8D8510mm\u4EE5\u5185\u4E0D\u8BA1\u8FDD\u89C4\uFF09\u3002\u63D0\u793A\uFF1A\u6A2A\u62C5\u7AEF\u90E8\u7684\u6784\u9020\u9700\u8003\u8651\u9002\u5B9C\u7ED1\u7EC6\u7EF3\uFF0C\u7528\u4E8E\u6302\u781D\u7801\u76D8\u6302\u94A9\u3002\n\n\uFF083\uFF09\u781D\u7801\u5982\u56FE9\u6240\u793A\uFF0C\u6BCF\u4E2A\u781D\u7801\u91CD\u91CF2kg\uFF0C\u76F4\u5F84100mm\uFF0C\u539A\u5EA640mm\uFF0C\u781D\u7801\u53CA\u781D\u7801\u76D8\u6302\u94A9\u7531\u4E3B\u529E\u65B9\u7EDF\u4E00\u63D0\u4F9B\u3002\n\n\uFF084\uFF09\u5E95\u677F\uFF08\u56FE10\uFF09\u5C3A\u5BF8300mm\xD7300mm\uFF0C\u5E95\u677F\u7531\u4E3B\u529E\u65B9\u7EDF\u4E00\u63D0\u4F9B\u3002\u5854\u8EAB\u7684\u67F1\u811A\u9700\u901A\u8FC7\u76F4\u5F844mm\u7684\u81EA\u653B\u87BA\u9489\uFF08\u56FE11\uFF09\u56FA\u5B9A\u4E8E\u5E95\u677F\uFF0C\u81EA\u653B\u87BA\u9489\u7531\u4E3B\u529E\u65B9\u7EDF\u4E00\u63D0\u4F9B\u3002\n\n\u9700\u8BBE\u8BA1\u5408\u7406\u3001\u7A33\u56FA\u7684\u67F1\u811A\u8FDE\u63A5\u6784\u9020\uFF0C\u5B9E\u73B0\u67F1\u811A\u4E0E\u5E95\u677F\u7684\u7262\u56FA\u8FDE\u63A5\u3002\u6BCF\u7EC4\u4F7F\u7528\u7684\u81EA\u653B\u87BA\u4E1D\u6570\u91CF\u4E0D\u5F97\u5927\u4E8E8\u4E2A\u3002\u6BCF\u4F7F\u75281\u4E2A\u87BA\u4E1D\uFF0C\u7ED3\u6784\u603B\u91CD\u8BA1\u589E\u52A01\u514B\u3002\n\n\u4E09\u3001\u6A21\u578B\u6750\u6599\u53CA\u5236\u4F5C\u5DE5\u5177\n\n3.1 \u6750\u6599\u89C4\u683C\u7528\u91CF\u53CA\u53C2\u8003\u529B\u5B66\u6307\u6807\n\n\uFF081\uFF09\u6A21\u578B\u5236\u4F5C\u6750\u6599\u7531\u7EC4\u59D4\u4F1A\u7EDF\u4E00\u63D0\u4F9B\uFF0C\u73B0\u573A\u5236\u4F5C\uFF0C\u53C2\u8D5B\u961F\u4F7F\u7528\u7684\u6750\u6599\u4EC5\u9650\u4E8E\u7EC4\u59D4\u4F1A\u63D0\u4F9B\u7684\u6750\u6599\uFF1B\n\uFF082\uFF09\u6A21\u578B\u91C7\u7528\u7AF9\u6750\u5236\u4F5C\uFF0C\u7AF9\u6750\u89C4\u683C\u53CA\u53D1\u653E\u91CF\u59821\u6240\u793A\uFF0C\u7AF9\u6750\u53C2\u8003\u529B\u5B66\u6307\u6807\u89C1\u88682\u3002\u7EC4\u59D4\u4F1A\u5BF9\u73B0\u573A\u53D1\u653E\u7684\u7AF9\u6750\u6750\u6599\u4EC5\u4ECE\u89C4\u683C\u548C\u6570\u91CF\u4E0A\u8D1F\u8D23\uFF1B\n\uFF083\uFF09\u4E3A\u6BCF\u961F\u63D0\u4F9B502\u80F6\u6C34\uFF0830g\u88C5\uFF094\u74F6\uFF0C\u7528\u4E8E\u7ED3\u6784\u6784\u4EF6\u4E4B\u95F4\u7684\u8FDE\u63A5\uFF1B\n\n\u88681 \u7AF9\u6750\u89C4\u683C\u53CA\u7528\u91CF\u4E0A\u9650\n\u7AF9\u76AE 1250\xD7430\xD70.20 (+0.05) \u96C6\u6210\u7AF9\u7247\uFF08\u5355\u5C42\uFF091\u5F20\n\u7AF9\u76AE 1250\xD7430\xD70.35 (+0.05) \u96C6\u6210\u7AF9\u7247\uFF08\u53CC\u5C42\uFF091\u5F20\n\u7AF9\u6746 930\xD76\xD71.0 (+0.5) \u96C6\u6210\u7AF9\u6750 10\u6839\n\u7AF9\u6746 930\xD72\xD72.0 (+0.5) \u96C6\u6210\u7AF9\u6750 10\u6839\n\u7AF9\u6746 930\xD73\xD73.0 (+0.5) \u96C6\u6210\u7AF9\u6750 10\u6839\n\n\u88682 \u7AF9\u6750\u53C2\u8003\u529B\u5B66\u6027\u80FD\u6307\u6807\n\u5BC6\u5EA6 0.8 g/cm\xB3\uFF1B\u987A\u7EB9\u6297\u62C9\u5F3A\u5EA6 60 MPa\uFF1B\u6297\u538B\u5F3A\u5EA6 30 MPa\uFF1B\u5F39\u6027\u6A21\u91CF 6 GPa\u3002\n\n3.2 \u5236\u4F5C\u5DE5\u5177\n\n\u7F8E\u5DE5\u5200\uFF082\u628A\uFF09\u30011\u7C73\u94A2\u5C3A\uFF081\u628A\uFF09\u3001\u7C97\u7802\u7EB8\uFF082\u5F20\uFF09\u3001\u6C34\u53E3\u94B3\uFF081\u628A\uFF09\u3001502\u80F6\u6C344\u74F6\uFF08\u89C4\u683C20g/\u74F6\uFF09\u3002\u5236\u4F5C\u5DE5\u5177\u7531\u4E3B\u529E\u65B9\u63D0\u4F9B\uFF0C\u5236\u4F5C\u5B8C\u6210\u540E\u5DE5\u5177\u9700\u8981\u56DE\u6536\u3002\n\n\u56DB\u3001\u6A21\u578B\u5C3A\u5BF8\u68C0\u6D4B\u53CA\u79F0\u91CD\n\n4.1 \u6A21\u578B\u5C3A\u5BF8\u68C0\u6D4B\n\n\u6A21\u578B\u56FA\u5B9A\u4E8E\u5E95\u677F\u540E\uFF0C\u5E94\u5BF9\u6A21\u578B\u76F8\u5173\u5C3A\u5BF8\u8FDB\u884C\u68C0\u6D4B\u3002\u5854\u8EAB\u5E94\u5728\u524D\u8FF0\u9EC4\u8272\u533A\u57DF\u5185\u3001\u6A2A\u62C5\u5E94\u5728\u524D\u8FF0\u7EFF\u8272\u533A\u57DF\u5185\uFF0C\u5982\u8D85\u51FA\u4E0A\u8FF0\u533A\u57DF\u548C\u5C3A\u5BF8\u89C4\u5B9A\uFF0C\u6309\u4EE5\u4E0B\u89C4\u5219\u8FDB\u884C\u7F5A\u5206\uFF1A\n\n\uFF081\uFF09\u8D85\u51FA10mm\uFF08\u542B\uFF09\u4EE5\u5185\uFF0C\u4E0D\u8FDB\u884C\u7F5A\u5206\uFF1B\n\uFF082\uFF09\u8D85\u51FA10mm\u4EE5\u4E0A\uFF0C\u5982\u52A0\u8F7D\u6210\u529F\uFF0C\u52A0\u8F7D\u5206\u987B\u4E58\u4EE5 0.5\u7684\u60E9\u7F5A\u7CFB\u6570\uFF1B\n\uFF083\uFF09\u8D85\u51FA20mm\u4EE5\u4E0A\uFF0C\u4E0D\u5F97\u52A0\u8F7D\uFF0C\u52A0\u8F7D\u5206\u4E3A\u96F6\u3002\n\n\u6302\u8F7D\u70B9\u4F4D\u7F6E\u9700\u5728\u6A2A\u62C5\u7AEF\u90E8\uFF0C\u5DE6\u53F3\u4E24\u4E2A\u6302\u8F7D\u70B9\u5B9E\u6D4B\u8DDD\u79BB\u5E94\u4E3A500mm\xB110mm\u3002\n\n4.2 \u6A21\u578B\u79F0\u91CD\n\n\u6A21\u578B\u56FA\u5B9A\u4E8E\u627F\u8F7D\u677F\u524D\u8FDB\u884C\u6A21\u578B\u79F0\u91CD\uFF0C\u5F97\u5230\u6A21\u578B\u8D28\u91CFM\u3002\n\n\u4E94\u3001\u6A21\u578B\u52A0\u8F7D\u53CA\u8BC4\u5224\n\n5.1 \u52A0\u8F7D\u65B9\u5F0F\n\n\u6A21\u578B\u91C7\u7528\u9759\u8F7D\u7684\u5F62\u5F0F\u5B8C\u6210\u3002\u52A0\u8F7D\u64CD\u4F5C\u7531\u53C2\u8D5B\u961F\u4F0D\u6210\u5458\u5B8C\u6210\uFF0C\u6A21\u578B\u5206\u4E09\u7EA7\u52A0\u8F7D\uFF1A\n\n\u7B2C\u4E00\u7EA7\u52A0\u8F7D\uFF1A\u5BF9\u79F0\u6302\u8F7D\uFF08\u6BCF\u8FB92kg\uFF09\n\u5728\u6BCF\u4E2A\u6A2A\u62C5\u7AEF\u90E8\u5206\u522B\u6302\u8F7D2kg\u7684\u781D\u7801\uFF0C\u4E00\u7EA7\u8377\u8F7D\u603B\u91CD4kg\uFF0C\u781D\u7801\u653E\u7F6E\u5B8C\u6BD5\u540E\u6301\u837710s\u89C6\u4E3A\u52A0\u8F7D\u5B8C\u6210\u3002\n\n\u7B2C\u4E8C\u7EA7\u52A0\u8F7D\uFF1A\u4E0D\u5BF9\u79F0\u6302\u8F7D\uFF08\u4E00\u8FB94kg\uFF0C\u53E6\u4E00\u8FB92kg\uFF09\n\u4E8E\u4E0A\u4E00\u7EA7\u52A0\u8F7D\u781D\u7801\u7684\u57FA\u7840\u4E0A\uFF0C\u5728\u5176\u4E2D\u4E00\u4FA7\u989D\u5916\u518D\u63021\u4E2A2kg\u7684\u781D\u7801\uFF0C\u4E8C\u7EA7\u8377\u8F7D\u603B\u91CD6kg\uFF0C\u781D\u7801\u653E\u7F6E\u5B8C\u6BD5\u540E\u6301\u837710s\u89C6\u4E3A\u52A0\u8F7D\u5B8C\u6210\u3002\n\n\u7B2C\u4E09\u7EA7\u52A0\u8F7D\uFF1A\u5BF9\u79F0\u6302\u8F7D\uFF08\u6BCF\u8FB96kg\uFF09\n\u5C06\u6302\u8F7D\u781D\u7801\u589E\u81F3\u6BCF\u4FA76kg\uFF0C\u4E09\u7EA7\u8377\u8F7D\u603B\u91CD12kg\uFF0C\u781D\u7801\u653E\u7F6E\u5B8C\u6BD5\u540E\u6301\u837710s\u89C6\u4E3A\u52A0\u8F7D\u5B8C\u6210\u3002\n\n5.2 \u8BC4\u5224\u65B9\u5F0F\n\n\uFF081\uFF09\u52A0\u8F7D\u6216\u6301\u8377\u671F\u95F4\uFF0C\u7531\u4E8E\u53C2\u8D5B\u961F\u4F0D\u64CD\u4F5C\u4E0D\u5F53\uFF08\u7ED1\u7EF3\u677E\u8131\u3001\u781D\u7801\u8131\u843D\u3001\u67F1\u811A\u5D29\u8131\u3001\u672A\u56FA\u5B9A\u597D\u7B49\uFF09\u5F15\u8D77\u6A21\u578B\u7834\u574F\uFF0C\u65E0\u6CD5\u7EE7\u7EED\u52A0\u8F7D\uFF0C\u89C6\u4E3A\u8BE5\u7EA7\u52A0\u8F7D\u5931\u8D25\uFF1B\n\uFF082\uFF09\u52A0\u8F7D\u6216\u6301\u8377\u671F\u95F4\uFF0C\u7ED3\u6784\u53D1\u751F\u6574\u4F53\u503E\u8986\u3001\u574D\u584C\u7B49\uFF0C\u89C6\u4E3A\u52A0\u8F7D\u5931\u8D25\uFF08\u8BE5\u7EA7\u52A0\u8F7D\u5931\u8D25\uFF0C\u4E4B\u524D\u5404\u7EA7\u52A0\u8F7D\u6210\u7EE9\u4ECD\u6709\u6548\uFF09\u3002\n\n\u516D\u3001\u8BC4\u5206\u9879\u53CA\u8BC4\u5206\u6807\u51C6\n\n6.1 \u6A21\u578B\u9009\u578B\u53CA\u5236\u4F5C\u8D28\u91CF\u2014\u201410\u5206\n\u7531\u8BC4\u59D4\u7ED3\u5408\u6A21\u578B\u7684\u7ED3\u6784\u5408\u7406\u6027\u4E0E\u521B\u65B0\u6027\u3001\u6A21\u578B\u5236\u4F5C\u8D28\u91CF\u4E0E\u7F8E\u89C2\u6027\u7EFC\u5408\u6253\u5206\u3002\n\n6.2 \u8BA1\u7B97\u4E66\u2014\u201410\u5206\n\u4E3A\u9F13\u52B1\u540C\u5B66\u4EEC\u5B66\u4E60\u7ED3\u6784\u5206\u6790\u8BA1\u7B97\u8F6F\u4EF6\uFF0C\u8BBE\u7F6E\u8BA1\u7B97\u4E66\u5F97\u5206\uFF0C\u8BA1\u7B97\u4E66\u9700\u5C55\u793A\u672C\u7EC4\u7684\u8BA1\u7B97\u6A21\u578B\u548C\u8BA1\u7B97\u7ED3\u679C\uFF08\u53D8\u5F62\u3001\u5E94\u529B\u3001\u67F1\u811A\u53CD\u529B\u7B49\uFF09\uFF0C\u7531\u8BC4\u59D4\u6839\u636E\u8BA1\u7B97\u4E66\u7684\u5206\u6790\u7ED3\u679C\u548C\u5236\u4F5C\u8D28\u91CF\u8FDB\u884C\u6253\u5206\u3002\u8BA1\u7B97\u4E66\u6253\u5370\u4E3A\u7EB8\u8D28\u6587\u4EF6\uFF0C\u548C\u624B\u5DE5\u5236\u4F5C\u6A21\u578B\u4E00\u8D77\u5E26\u5230\u6BD4\u8D5B\u73B0\u573A\u3002\u63A8\u8350\u4F7F\u7528\u4F46\u4E0D\u9650\u4E8E\u5982\u4E0B\u8F6F\u4EF6\u8FDB\u884C\u7ED3\u6784\u5EFA\u6A21\u8BA1\u7B97\uFF1AMIDAS\u3001SAP2000\u3001 PKPM\u3001YJK\u3001ANSYS\u3001ABAQUS\u3001\u2026\u2026\n\n6.3 \u6A21\u578B\u627F\u8F7D\u529B\u2014\u2014\u7B2C\u4E00\u7EA7\u52A0\u8F7D\u6EE1\u520625\uFF0C\u7B2C\u4E8C\u7EA7\u52A0\u8F7D\u6EE1\u520625\uFF0C\u7B2C\u4E09\u7EA7\u52A0\u8F7D\u6EE1\u520630\n\u6A21\u578B\u627F\u8F7D\u529B\u5F97\u5206\u6309\u4E0B\u5F0F\u8BA1\u7B97\uFF1A\n\u5F0F\u4E2D\uFF1A\nM1i\u3001M2i\u3001M3i\u2014\u2014\u67D0\u7EA7\u52A0\u8F7D\u4E2D\u7B2C i \u7EC4\u53C2\u8D5B\u961F\u4F0D\u7684\u6A21\u578B\u81EA\u91CD\uFF1BM1,min\u3001M2,min\u3001M3,min\u2014\u2014\u67D0\u7EA7\u52A0\u8F7D\u4E2D\uFF0C\u52A0\u8F7D\u6210\u529F\u7684\u6A21\u578B\u4E2D\u7684\u6700\u5C0F\u6A21\u578B\u81EA\u91CD\u3002\n\n\u63D0\u793A1\uFF1A\u6BD4\u8D5B\u7684\u5173\u952E\u662F\u5728\u76F8\u540C\u8377\u8F7D\u4E14\u7ED3\u6784\u4E0D\u5012\u584C\u7684\u60C5\u51B5\u4E0B\uFF0C\u6BD4\u8C01\u7684\u6A21\u578B\u66F4\u8F7B\uFF01\n\u63D0\u793A2\uFF1A\u6CE8\u610F\u4E3B\u4F53\u7ED3\u6784\u67F1\u811A\u7684\u53D7\u529B\u5206\u6790\uFF0C\u4E0D\u5BF9\u79F0\u6302\u8F7D\u65F6\u53EF\u80FD\u51FA\u73B0\u4E00\u4FA7\u67F1\u811A\u53D7\u62C9\u7684\u60C5\u51B5\uFF0C\u5236\u4F5C\u6A21\u578B\u65F6\u8BBE\u7F6E\u5408\u7406\u7684\u67F1\u811A\u951A\u56FA\u65B9\u5F0F\u3002\n\u63D0\u793A3\uFF1A\u6A21\u578B\u6784\u4EF6\u7684\u624B\u5DE5\u5236\u4F5C\u65B9\u6CD5\u5EFA\u8BAE\u67E5\u9605\u7ED3\u6784\u7ADE\u8D5B\u76F8\u5173\u7F51\u7EDC\u8D44\u6599\u548C\u6559\u5B66\u89C6\u9891\u3002\n\n6.4 \u6700\u4F73\u65B0\u610F\u5956\uFF08\u22641\u7EC4\uFF09\n\u901A\u8FC7\u4E00\u7EA7\u8377\u8F7D\u7684\u5C0F\u7EC4\u4E2D\uFF0C\u5BF9\u4E8E\u6A21\u578B\u7ED3\u6784\u5408\u7406\uFF0C\u624B\u5DE5\u5236\u4F5C\u826F\u597D\uFF0C\u5177\u6709\u4E00\u5B9A\u7684\u521B\u65B0\u6027\u4E0E\u8F83\u5927\u7684\u8FDB\u6B65\u7A7A\u95F4\uFF0C\u7ECF\u8BC4\u59D4\u5546\u8BA8\u540E\u9009\u51FA\u4E00\u7EC4\u83B7\u5956\uFF0C\u672C\u5956\u9879\u5B81\u7F3A\u6BCB\u6EE5\u3002\n\n\u51FA\u9898\u6559\u5E08\uFF1A\u6CB3\u6D77\u5927\u5B66\u571F\u6728\u9662\u7ED3\u6784\u6240\u674E\u5B97\u4EAC lizongjing@hhu.edu.cn\n';
      function baselineParams() {
        return {
          schema_version: schema.SCHEMA_VERSION,
          case_id: "builtin_baseline_3x3",
          source: "builtin_baseline",
          structure: {
            preset: "transmission_tower",
            design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: "3x3", screw_count: 4 }
          },
          material: { ...schema.MATERIAL_REFERENCE, value_kind: "reference" },
          load_case: "level2_6kg_asym",
          hold_seconds: 10,
          solver: "formula"
        };
      }
      function templateTower() {
        const bp = baselineParams();
        const m = geo.buildTowerModel(bp.structure.design_variables, bp.material);
        const idMap = {};
        let seq = 1;
        const nodes = Object.keys(m.nodes).map((k) => {
          const v = m.nodes[k], id = seq++;
          idMap[k] = id;
          return { id, x: v.x, y: v.y, z: v.z, fixed: m.feet.includes(k) };
        });
        const edges = m.bars.map((b, i) => ({ id: i + 1, a: idMap[b.n1], b: idMap[b.n2], group: b.group }));
        return {
          ok: true,
          name: "\u8F93\u7535\u5854\u6700\u5C0F\u6A21\u677F",
          source: "builtin_baseline_3x3",
          nodes,
          edges,
          feet: m.feet.map((k) => idMap[k]),
          hangs: m.hangs,
          metrics: m.metrics,
          envelope: schema.FIXED_ENVELOPE,
          note: "\u6E90\u81EA\u8D5B\u9898\u56FA\u5B9A\u5305\u7EDC\u7684\u56DB\u68F1\u53F0\u5854\u8EAB+\u53CC\u4FA7\u6A2A\u62C5+\u56DB\u57FA\u5E95\u652F\u5EA7\u6700\u5C0F\u6A21\u677F\uFF0C\u53EF\u5728\u8BBE\u8BA1\u53F0\u76F4\u63A5\u62D6\u52A8\u6539\u9020\uFF1B\u672A\u7ECF\u5B9E\u6D4B\uFF0C\u4EC5\u4F5C\u7ED3\u6784\u8D77\u70B9\u3002"
        };
      }
      function extractDocx(base64) {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const files = fflate.unzipSync(bytes);
        const xmlBytes = files["word/document.xml"];
        if (!xmlBytes) throw new Error("docx \u7F3A\u5C11 word/document.xml");
        let xml = new TextDecoder("utf-8").decode(xmlBytes);
        xml = xml.replace(/<\/w:p>/g, "\n").replace(/<w:br[^>]*\/>/g, "\n").replace(/<w:tab[^>]*\/>/g, "	");
        let text = xml.replace(/<[^>]+>/g, "");
        text = text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d));
        return text;
      }
      function intakeExtract(filename, base64) {
        const ext = String(filename || "upload").split(".").pop().toLowerCase();
        if (!base64) return { error: "\u7F3A\u5C11\u6587\u4EF6\u5185\u5BB9" };
        let bytes;
        try {
          const bin = atob(base64);
          bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        } catch {
          return { error: "\u6587\u4EF6\u5185\u5BB9\u7F16\u7801\u65E0\u6548" };
        }
        if (!bytes.length) return { error: "\u6587\u4EF6\u4E3A\u7A7A" };
        if (bytes.length > 25 * 1024 * 1024) return { error: "\u6587\u4EF6\u8D85\u8FC7 25MB \u4E0A\u9650" };
        try {
          if (ext === "docx") {
            const text = extractDocx(base64);
            return { filename, format: "docx", text, notes: "\u6D4F\u89C8\u5668\u7AEF\u89E3\u538B word/document.xml", bytes: bytes.length };
          }
          if (["txt", "md", "dxf", "csv", "log"].includes(ext)) {
            let text = new TextDecoder("utf-8").decode(bytes);
            if (text.charCodeAt(0) === 65279) text = text.slice(1);
            return { filename, format: ext, text, notes: "", bytes: bytes.length };
          }
          return { error: "\u6682\u4E0D\u652F\u6301 ." + ext + "\uFF1B\u8BF7\u4E0A\u4F20 .docx / .txt / .md / .dxf" };
        } catch (e) {
          return { error: "\u6587\u4EF6\u89E3\u6790\u5931\u8D25\uFF1A" + e.message };
        }
      }
      var Engine = {
        SCHEMA_VERSION: schema.SCHEMA_VERSION,
        health() {
          return {
            ok: true,
            service: "browser-core",
            schema_version: schema.SCHEMA_VERSION,
            solvers: schema.SOLVERS,
            midas: { status: () => "not_required" },
            python_core: { available: true, engines: ["FormulaEngine"], isolation: "in-browser" },
            note: "\u7EAF\u6D4F\u89C8\u5668\u5185\u6838\uFF1A\u8BA1\u7B97/\u89E3\u6790/\u89E3\u8BFB\u5168\u90E8\u672C\u5730\u5B8C\u6210\uFF0C\u65E0\u9700\u670D\u52A1\u7AEF"
          };
        },
        builtin() {
          return { ok: true, text: BUILTIN_TEXT, name: "\u5947\u601D\u5999\u60F3\u7ED3\u6784\u7ADE\u8D5B\uFF08\u5185\u7F6E\uFF09" };
        },
        schema() {
          return {
            schema_version: schema.SCHEMA_VERSION,
            fixed_envelope: schema.FIXED_ENVELOPE,
            material_reference: schema.MATERIAL_REFERENCE,
            sections: schema.SECTIONS,
            load_cases: schema.LOAD_CASES,
            criteria_defs: schema.CRITERIA_DEFS.map((c) => ({
              ...c,
              name: (terms.CRITERIA_LABELS[c.id] || {}).name || c.name,
              mechanism: (terms.CRITERIA_LABELS[c.id] || {}).mechanism || ""
            })),
            assumptions: schema.ASSUMPTIONS,
            solvers: schema.SOLVERS,
            deviation_header: compare.DEVIATION_HEADER,
            not_measured: compare.NOT_MEASURED
          };
        },
        baseline: baselineParams,
        templateTower,
        simulateCanvas: solve.simulateCanvas,
        simulateLevels: solve.simulateLevels,
        solve: solve.solve,
        solveAll: solve.solveAll,
        intakeExtract,
        parseCad: parseCad.parseDxf,
        parseDesignBook: parseBook.parseDesignBook,
        readRequirement
      };
      if (typeof window !== "undefined") window.Engine = Engine;
      if (typeof module !== "undefined" && module.exports) module.exports = Engine;
    }
  });
  var __entry = require_entry();
  // 计算书/内核解剖需要逐步调用同一批模块；这里只读暴露，不改变求解路径。
  try {
    __entry._internals = {
      schema: require_schema(),
      geometry: require_geometry(),
      linalg: require_linalg(),
      stiffness: require_stiffness(),
      criteria: require_criteria(),
    };
  } catch (e) { /* 保持原行为 */ }
  return __entry;
})();
