# 语义色 Token 映射表 (S1)

> 扫描范围：`single-source/` 下所有 `.html` / `.css` / `.js`（不含 node_modules）
> 扫描日期：2026-12-01
> 原始产物：
> - `tools/hex-scan-report.csv` — 326 个唯一 hex
> - `tools/rgba-scan-report.csv` — 138 个唯一 rgba/rgb
> - 排除 echarts.min.js 后唯一 hex = 241
> - three.js `0x` 数字常量：single-source 中未出现（无 three.js）

---

## 0. 扫描策略说明

### 0.1 需要替换的硬编码（约 45 个 hex）
**标准**：同时出现在 2+ 个"业务文件"（design.html / generator.html / index.html / reader.html / flow.css / agent-bridge.js / workbench.css）中，**且**不是 CSS 变量定义值。

### 0.2 CSS 变量定义值（保留不动，约 180+ 个 hex）
workbench.css 内置了 **8 套深色主题 + 1 套默认浅色** 的局部 token 系统（`--wb-bg:#15110a` 这种写法）。这些单值 hex **就是各自主题的调色板**，不能直接替换为全局 token。详见 §7。

### 0.3 vendor（echarts.min.js / vv-report）
echarts.min.js 里约 80 个 hex、vv-report.html 里约 20 个 hex 都是第三方调色板，**直接白名单**。

### 0.4 type=color input 的 value 字段
design.html L699/L700 有 `<input type="color" value="var(--ok)">` — 这两处已经用 `var()` 了，但如果有其他写死 hex 的 type=color input 必须**保留 hex 字面值**（浏览器不支持 var() 作为 color input value）。

### 0.5 JS 里的 Canvas 绘图颜色
design.html L1591-1628 一带的 `ctx.strokeStyle='#ff5a4a'` 这种 Canvas 绘图色需要替换为 `getComputedStyle(document.body).getPropertyValue('--token-name')`，不能直接写 var()。替换脚本要注意这一点。

### 0.6 注释里的 hex
扫描脚本已通过 `\b` 词边界排除大部分注释内联数字，但少量留在注释里的 hex 忽略。

---

## 1. flow.css 已有的 Token 基线

| Token | 值 | 用途 |
|---|---|---|
| `--bg` | `#f4f6f9` | 页面背景 |
| `--surface` | `#ffffff` | 卡片/面板 |
| `--surface2` | `#f8fafc` | 次级卡片 |
| `--surface3` | `#eef2f7` | 最深 surface |
| `--ink` | `#131e2d` | 主文字 |
| `--ink2` | `#475a70` | 次文字 |
| `--ink3` | `#8b99ab` | 最弱文字 |
| `--line` | `#e1e7ef` | 主边框 |
| `--line2` | `#cbd6e3` | 次级边框 |
| `--brand` | `#0b4f8a` | 品牌蓝 |
| `--brand2` | `#0b4f8a` | 兼容别名（同值） |
| `--brandSoft` | `rgba(11,79,138,.08)` | 品牌浅底 |
| `--brandLine` | `rgba(11,79,138,.22)` | 品牌描边 |
| `--ok` | `#0d7a5a` | 成功 |
| `--okSoft` | `rgba(13,122,90,.10)` | 成功浅底 |
| `--bad` | `#b42318` | 错误 |
| `--badSoft` | `rgba(180,35,24,.10)` | 错误浅底 |
| `--warn` | `#b5651d` | 警告深橙 |
| `--warnSoft` | `rgba(181,101,29,.10)` | 警告浅底 |
| 兼容别名 | `--gold/--orange/--yellow→--warn`，`--teal→--ok`，`--blue→--brand` | 向后兼容 |

---

## 2. 主牌色族（品牌蓝）

| hex | 频次 | 分布文件 | 建议 token | 替换策略 |
|---|---|---|---|---|
| `#0b4f8a` | 51 | agent-bridge.js, flow.css, generator.html, index.html, reader.html, workbench.css | `--brand` | 直接替换 |
| `#073d6c` | 7 | agent-bridge.js, design.html, generator.html, index.html, reader.html, workbench.css | **新增 `--brandDeep:#073d6c`** | 深蓝黑（比 brand 深 18%），用于深色标题、副标题强调色 |
| `#131e2d` | 15 | agent-bridge.js, flow.css, generator.html, index.html, reader.html, workbench.css | `--ink` | 已是 token 值 |
| `#1a6fb8` | 1 | index.html | **临时：`--brand`** | 品牌渐变中间层（L24 渐变 `#0b4f8a→#1a6fb8`），也可用 `color-mix(in srgb, var(--brand) 72%, white)` |
| `#0a3a63` | 1 | index.html | **临时：`color-mix(...)`** | 渐变最深点 |
| `#0e5c9f` | 1 | index.html | **临时：`color-mix(...)`** | 渐变最亮点 |
| `#3f8fd6` | 4 | design.html | **新增 `--brandMid:#3f8fd6`** | 中等蓝，用于 Canvas 坐标轴色（design.html L1595） |
| `#60a5fa` | 6 | design.html | **新增 `--brandLight:#60a5fa`** | 亮蓝，用于 Canvas Z 轴、证据来源 chip 色 |

---

## 3. 成功色族

| hex | 频次 | 分布文件 | 建议 token | 替换策略 |
|---|---|---|---|---|
| `#0d7a5a` | 12 | agent-bridge.js, flow.css, generator.html, index.html, reader.html | `--ok` | 已是 token |
| `#0f7b5a` | 1 | workbench.css | `--ok` | 差异极小（仅 hue 微调），统一 |
| `#3fa87a` | 10 | design.html, workbench.css | **新增 `--okLight:#3fa87a`** | 成功色的浅版本，用于深主题的 --wb-ok |
| `#12a97a` | 1 | design.html | **新增 `--okDot:#12a97a`** | 在线状态点色（conn.on.dot） |
| `#109170` | 1 | index.html | `--okLight` | 与 #3fa87a 同用途，统一 |
| `#0a6249` | 1 | index.html | `--ok` | hover 态加深（.btn.go:hover），可用 `color-mix(black, var(--ok) 80%)` |
| `#0b5c44` | 2 | design.html | `--okDeep` | 深成功色（.chk.row.bad 其实是 bad 背景？不对，实际是 OK 背景的反色… 见下） |
| `#bfe6d7` | 9 | agent-bridge.js, design.html, flow.css, generator.html, index.html, reader.html | **新增 `--okBorder:#bfe6d7`** | okSoft 的边框色 |
| `#e6f5ef` | 8 | agent-bridge.js, design.html, generator.html, index.html, reader.html, workbench.css | **新增 `--okSurface:#e6f5ef`** | okSoft 的背景色（比 rgba(13,122,90,.10) 更浅的实色） |
| `#94a3b8` | 2 | design.html | `--ink3` | 灰阶，见 §6 |

---

## 4. 警告/琥珀金族（已从 flow.css 移除，但硬编码仍大量存在）

| hex | 频次 | 分布文件 | 建议 token | 替换策略 |
|---|---|---|---|---|
| `#b5651d` | 1 | flow.css | `--warn` | 已是 token |
| `#b8760a` | 1 | workbench.css | `--warn` | workbench 默认主题的 --wb-warn，统一 |
| `#a05a00` | 4 | generator.html, index.html | `--warn` | 深警告色（verdict 标签） |
| `#8a4d00` | 1 | index.html | **新增 `--warnDeep:#8a4d00`** | 警告最深变体 |
| `#f2c265` | 14 | design.html, flow.css | **白名单标注：品牌历史遗留，需人工决策** | 被注释标为"琥珀金已移除"但实际还在用。design.html 里用作 `.sk.EXPERIMENT_CALIBRATED` chip 背景、参数行等。决策：保留 → 作为 `--warnLegacy`，彻底移除 → 全换为 --warnSoft |
| `#e8b84a` | 9 | design.html, generator.html, index.html, reader.html, tour.js, workbench.css, workbench.js | **新增 `--warnLegacy:#e8b84a`** | 浅琥珀金，workbench dark 主题的 --wb-brand |
| `#e0b34c` | 9 | workbench.css | `--warnLegacy` | 更深一点的琥珀金，8 套 dark 主题统一用这个做 --wb-warn |
| `#f0ddb4` | 2 | flow.css | **新增 `--warnBorder:#f0ddb4`** | warnSoft 边框色 |
| `#fdf4e3` | 2 | index.html, workbench.css | **新增 `--warnSurface:#fdf4e3`** | warnSoft 背景色 |
| `#ff9b7a` | 7 | design.html | **新增 `--warnPeach:#ff9b7a`** | 警告色中偏粉橙（frozen-tag 相关），不属于金族 |
| `#fb923c` | 7 | design.html | **新增 `--warnOrange:#fb923c`** | 亮橙警告（evidence tag、颜色行） |
| `#ff9f7f` | 3 | echarts.min.js | vendor | |

### 琥珀金残留决策建议

flow.css 注释明确写"琥珀金已移除"，但实际代码里 design.html 14 处、flow.css 2 处仍在用 `#f2c265`。S2 替换脚本时应：
- `#f2c265` → **`--warn`**（彻底移除琥珀金，回归克制警告色）
- `#e8b84a` / `#e0b34c` → **workbench.css 内部自洽**（这些是 dark 主题 palette 的一部分，不能换）
- 但需单独评估：workbench.css 深色主题里 `--wb-brand:#e8b84a` 这种设计意图（它是故意用琥珀金当 dark 主题主色的）

---

## 5. 错误/红色族

| hex | 频次 | 分布文件 | 建议 token | 替换策略 |
|---|---|---|---|---|
| `#b42318` | 14 | agent-bridge.js, flow.css, generator.html, index.html, reader.html | `--bad` | 已是 token |
| `#c0392b` | 1 | workbench.css | `--bad` | workbench 默认主题 --wb-bad，统一 |
| `#d9564a` | 9 | design.html, workbench.css | **新增 `--badLight:#d9564a`** | 浅错误色，8 套 dark 主题统一用 |
| `#a32c20` | 4 | design.html, generator.html | **新增 `--badDeep:#a32c20`** | 深错误色 |
| `#0b5c44` | 2 | design.html | **⚠ 注意** | design.html L90 写的是 `.chk .row.bad{color:#a32c20}`，我扫 `#0b5c44` 在 L3536 是 Canvas 绘图背景色。不要混淆 |
| `#f3c9c5` | 8 | agent-bridge.js, design.html, flow.css, generator.html, index.html, reader.html | **新增 `--badBorder:#f3c9c5`** | badSoft 边框色 |
| `#fdeceb` | 7 | agent-bridge.js, design.html, generator.html, index.html, reader.html, workbench.css | **新增 `--badSurface:#fdeceb`** | badSoft 背景色 |
| `#f3c7c0` | 3 | design.html, generator.html | `--badSurface` | 略深，视觉上接近，可统一 |
| `#fff4f2` | 3 | design.html, generator.html | `--badSurface` | 更浅，也统一 |
| `#ff5a4a` | 4 | design.html | **新增 `--badChart:#ff5a4a`** | Canvas 绘图用红色（design.html L1591 坐标轴） |
| `#e04b3a` | 1 | design.html | `--bad` | 略不同 shade |
| `#cc4444` | 2 | design.html | `--bad` | 等比深一点 |
| `#ff6b5a` | 1 | vv-report.html | vv-report vendor 内联，可标 `--badChart` | |

---

## 6. 灰阶族

| hex | 频次 | 分布文件 | 建议 token |
|---|---|---|---|
| `#f4f6f9` | 22 | flow.css, generator.html, index.html, reader.html, workbench.css | `--bg` |
| `#ffffff` | 130 | 全部 | `--surface` |
| `#f8fafc` | 24 | 全部 | `--surface2` |
| `#eef2f7` | 14 | flow.css, generator.html, index.html, workbench.css | `--surface3` |
| `#eaf2fa` | 17 | agent-bridge.js, design.html, generator.html, index.html, reader.html, workbench.css | **新增 `--brandSurface:#eaf2fa`** |
| `#131e2d` | 15 | 全部 | `--ink` |
| `#475a70` | 26 | 全部 | `--ink2` |
| `#8b99ab` | 29 | 全部 | `--ink3` |
| `#e1e7ef` | 47 | agent-bridge.js, flow.css, generator.html, index.html, reader.html | `--line` |
| `#cbd6e3` | 7 | flow.css, generator.html, index.html, reader.html | `--line2` |
| `#8a94a8` | 6 | design.html, generator.html, index.html, reader.html, workbench.css, workbench.js | **新增 `--inkMid:#8a94a8`** | 介于 ink2 和 ink3 之间的灰 |
| `#66798f` | 5 | generator.html | `--ink2` | 视觉差异 < 5%，可并入 ink2 |
| `#464646` | 5 | echarts.min.js | vendor |
| `#666666` | 5 | echarts.min.js | vendor |
| `#888888` | 6 | design.html, generator.html, index.html, reader.html, workbench.js | `--ink3` | 标准浏览器灰，可并入 ink3 |
| `#cccccc` | 14 | echarts.min.js | vendor |
| `#212121` | 7 | echarts.min.js | vendor |
| `#333333` | 7 | echarts.min.js | vendor |
| `#111111` | 2 | vv-report.html | vendor |
| `#14181f` | 9 | workbench.css | **workbench 局部**：dark 顶栏 fallback 颜色 |
| `#1d242e` | 3 | workbench.css | **workbench 局部**：dark body 背景 |
| `#2a3547` | 5 | design.html, tour.js | **新增 `--inkDark:#2a3547`** | 深 ink（Canvas 绘图文字） |
| `#2f3a49` | 3 | workbench.css | **workbench 局部**：dark 主题边框 |
| `#d8e0ea` | 4 | workbench.css | **新增 `--inkDarkText:#d8e0ea`** | dark 主题下的主文字色（亮白） |
| `#cfe0f0` | 11 | agent-bridge.js, design.html, generator.html, index.html, reader.html | **新增 `--brandLineSoft:#cfe0f0`** | 比 brandLine 更浅的蓝描边 |
| `#dfe7f2` | 2 | design.html, tour.js | `--line2` | |
| `#d6ff6a` | 2 | index.html | **⚠ 意外色**。index.html L312 `.btn.go:hover` 竟然是亮黄绿。决策：要么 bug 要改，要么新增 `--goCta:#d6ff6a` | 建议：改为 `color-mix(in srgb, var(--ok) 60%, #d6ff6a)` 或直接 --ok |
| `#94a3b8` | 2 | design.html | `--ink3` | slate-400，接近 ink3 |
| `#96bfff` | 2 | echarts.min.js | vendor |
| `#64748b` | 1 | index.html | `--ink3` | |

---

## 7. workbench.css 主题系统（8 套）—— **全部白名单**

workbench.css 从 L15 起是 **`:root` 默认浅色** + **7 套 `body.wb-theme-xxx` 深色主题**。每套主题约 18-20 个 hex（4 个 bg surface / 3 个 ink / 2 个 line / 5 个 brand+soft+line / 3 个语义 ok/warn/bad）。

这些 hex **不能替换为全局 token**，因为它们是各自主题的调色板自洽体系。如果要把 workbench 主题并入全局 token，是下一阶段工作。

| 主题 | selector | 主色 (--wb-brand) | 品牌深 (--wb-brand2) | OK | WARN | BAD |
|---|---|---|---|---|---|---|
| 默认浅色 | `:root` | `#0b4f8a` | `#073d6c` | `#0f7b5a` | `#b8760a` | `#c0392b` |
| 青石墨 | `.wb-theme-slate` | `#4dd0e1` | `#2aa8bc` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 紫暮 | `.wb-theme-purple` | `#b57edc` | `#8b5cb0` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 苔林 | `.wb-theme-moss` | `#66cc99` | `#40a870` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 余烬微光 | `.wb-theme-ember` | `#e87830` | `#c45a10` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 玫瑰 | `.wb-theme-rose` | `#e85a8a` | `#c0306a` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 冰蓝 | `.wb-theme-ice` | `#5ac0f0` | `#2098d0` | `#3fa87a` | `#e0b34c` | `#d9564a` |
| 石墨 | `.wb-theme-graphite` | `#8a94a8` | `#6a7488` | `#3fa87a` | `#e0b34c` | `#d9564a` |

**语义**：8 套主题的 ok/warn/bad 基本统一（`#3fa87a` / `#e0b34c` / `#d9564a`），brand 随主题变化。这套体系在 S2 替换时应整体保留。

**例外 — workbench.css 里真正的硬编码（非 CSS 变量）：**

workbench.css L180-425 之间有几行 **不是 CSS 变量定义、而是直接写在选择器里的硬编码**：

| 行号 | hex | 上下文 | 建议 token |
|---|---|---|---|
| L180,216,230,234,241,257,262,305 | `#14181f` | `.wb-more>summary`, `.wb-tbtn`, `.wb-mode-badge.on:hover`, `.wb-g-h.on` | **新增 `--wb-inkDark:#14181f`**（workbench 自己的 dark ink 色，不要和全局冲突） |
| L356-365 | `#fff, #1d242e, #f4f6f9, #f8fafc, #eef2f7, #eaf2fa, #e6f5ef, #fdf4e3, #fdeceb` | `body.wb-on .wb-stage [style*="..."]` — 这组就是 **把硬编码 hex 作为选择器来反向翻色** | **白名单**，这些是 attribute selector 的一部分，不能用 token（CSS 选择器不认 var()） |
| L370,376,377,382,383,385 | `#1d242e, #d8e0ea, #2f3a49, #222b37` | 同上，deep 主题翻色兜底 | **白名单** |

---

## 8. 其他零散色（单例或非常低频，出现在 design.html / vv-report）

这些大多是 **Canvas 绘图色**、**chip 装饰色**、**图表渐变色**。处理策略：
- 频次 1 的单例：在 S2 中 **先统计实际用途** 再决定是否替换（有些是一次性调试色）
- Canvas 绘图色：替换时用 `--xxxChart` 语义 token
- 数据点色（如散点图）：保留硬编码（CSS token 不适用，需要 JS 动态控制）

| hex | 频次 | 文件 | 用途猜测 | 建议 |
|---|---|---|---|---|
| `#6b4fa0` | 1 | generator.html | 紫色，无明显语义 | 查代码再定 |
| `#a78bfa` | 3 | vv-report.html, design.html | 淡紫 chip（EXPERIMENT_CALIBRATED 背景） | **新增 `--chipPurple:#a78bfa`** |
| `#38bdf8` | 3 | vv-report.html, design.html | 亮蓝 chip | **新增 `--chipCyan:#38bdf8`** |
| `#5ac0f0` | 6 | design.html 等 | 冰蓝主题 brand | 见 §7，workbench 主题 |
| `#4dd0e1` | 6 | design.html 等 | 青石墨主题 brand | 见 §7 |
| `#e85a8a` | 6 | design.html 等 | 玫瑰主题 brand | 见 §7 |
| `#e87830` | 6 | design.html 等 | 余烬主题 brand | 见 §7 |
| `#b57edc` | 6 | design.html 等 | 紫暮主题 brand | 见 §7 |
| `#66cc99` | 6 | design.html 等 | 苔林主题 brand | 见 §7 |
| `#ffafa5` | 1 | design.html | 淡粉灰 | 查代码 |
| `#cfe6cf` | 1 | design.html | 淡绿灰 | 查代码 |
| `#e4f5ee` | 1 | design.html | 浅绿底（okSurface 同系） | 可 → `--okSurface` |
| `#b8d9c8` | 1 | design.html | 更浅绿 | 查代码 |
| `#dbe9f7` | 1 | index.html | 极淡蓝 | 查代码 |
| `#e8f1fa` | 1 | design.html | 极淡蓝 | 可 → `--brandSurface` |
| `#fbfcfe` | 2 | design.html, index.html | 近白带极微蓝 | → `--surface` |
| `#fafbfd` | 3 | index.html | 近白 | → `--surface` |
| `#eafff5` | 1 | index.html | 极淡绿 | 可 → `--okSurface` |
| `#fff4f2` | 3 | design.html | 极淡红 | 可 → `--badSurface` |
| `#ffe9e6` | 1 | index.html | 极淡红 | 可 → `--badSurface` |
| `#fff4dd` | 1 | index.html | 极淡黄 | 可 → `--warnSurface` |
| `#ffe6b0` | 1 | design.html | 淡黄 | 查代码 |
| `#ffe9b0` | 1 | tour.js | 淡黄 | 查代码 |
| `#f0ddb4` | 2 | flow.css | warnSoft 边框 | **新增** |
| `#0088ff` | 1 | design.html | 蓝色 outline（`[data-sp-bindable="database"]`） | **白名单**：属性选择器，CSS 不认 var() |
| `#3a2a06` | 1 | flow.css | `.fw-next.gold{color:#3a2a06}` | **新增 `--goldText:#3a2a06`**（gold 按钮文字色，背景用 --gold/--warn） |
| `#3a2a12` | 1 | flow.js | 深琥珀金 | 查代码 |
| `#8a6a2a` | 2 | flow.js, tour.js | 琥珀金变体 | 查代码 |

---

## 9. rgba() 聚类

### 9.1 rgba(brand 基 11,79,138, alpha) — 品牌色变体

| 原 rgba | 计数 | 建议 token | 备注 |
|---|---|---|---|
| `rgba(11,79,138,.04)` | 2 | `--brandSoft-4` | |
| `rgba(11,79,138,.05)` | 7 | `--brandSoft-5` | |
| `rgba(11,79,138,.06)` | 1 | → --brandSoft-5 | |
| `rgba(11,79,138,.07)` | 4 | `--brandSoft-7` | |
| `rgba(11,79,138,.08)` | 3 | `--brandSoft` | 已是 token |
| `rgba(11,79,138,.09)` | 3 | → --brandSoft | |
| `rgba(11,79,138,.10)` | 0 | — | 没被用到 |
| `rgba(11,79,138,.12)` | 1 | 合并 | |
| `rgba(11,79,138,.15)` | 1 | 合并 | |
| `rgba(11,79,138,.20)` | 1 | → --brandLine | |
| `rgba(11,79,138,.22)` | 2 | `--brandLine` | 已是 token |
| `rgba(11,79,138,.26)` | 1 | 合并 | |
| `rgba(11,79,138,.28)` | 1 | 合并 | |
| `rgba(11,79,138,.30)` | 3 | `--brandSoft-30` | |
| `rgba(11,79,138,.50)` | 1 | 合并 | |

### 9.2 rgba(ok 基 13,122,90, alpha)

| 原 rgba | 计数 | 建议 token |
|---|---|---|
| `rgba(13,122,90,.07)` | 1 | 合并 |
| `rgba(13,122,90,.08)` | 1 | 合并 |
| `rgba(13,122,90,.10)` | 1 | `--okSoft`（flow.css 已有） |
| `rgba(13,122,90,.12)` | 2 | 合并 |
| `rgba(13,122,90,.14)` | 3 | 合并 |
| `rgba(13,122,90,.18)` | 1 | 合并 |
| `rgba(13,122,90,.25)` | 2 | 合并 |
| `rgba(13,122,90,.28)` | 2 | 合并 |
| `rgba(13,122,90,.30)` | 2 | 合并 |
| `rgba(13,122,90,.50)` | 1 | 合并 |
| `rgba(15,123,90,.12)` | 1 | ok 基色微小差异，合并到 --okSoft |

### 9.3 rgba(bad 基 180,35,24, alpha)

| 原 rgba | 计数 | 建议 token |
|---|---|---|
| `rgba(180,35,24,.08)` | 1 | 合并 |
| `rgba(180,35,24,.10)` | 2 | `--badSoft`（flow.css 已有） |
| `rgba(180,35,24,.12)` | 1 | 合并 |
| `rgba(180,35,24,.22)` | 1 | 合并 |
| `rgba(180,35,24,.25)` | 2 | 合并 |
| `rgba(180,35,24,.30)` | 3 | 合并 |

### 9.4 rgba(warn 基 160,90,0 / 181,101,29, alpha)

| 原 rgba | 计数 | 建议 token |
|---|---|---|
| `rgba(181,101,29,.10)` | 1 | `--warnSoft`（flow.css 已有） |
| `rgba(181,101,29,.12)` | 1 | 合并 |
| `rgba(160,90,0,.08)` | 1 | 合并 |
| `rgba(160,90,0,.09)` | 1 | 合并 |
| `rgba(160,90,0,.10)` | 2 | `--warnSoft` |
| `rgba(160,90,0,.28)` | 1 | 合并 |
| `rgba(232,184,74,.07)` | 1 | 琥珀金，需决策 |
| `rgba(232,184,74,.08)` | 1 | 琥珀金 |
| `rgba(232,184,74,.10)` | 1 | 琥珀金 |
| `rgba(232,184,74,.14)` | 1 | 琥珀金 |
| `rgba(232,184,74,.25)` | 2 | 琥珀金 |
| `rgba(232,163,61,.14)` | 1 | 琥珀金深 variant |
| `rgba(232,163,61,.40)` | 1 | 琥珀金深 variant |
| `rgba(242,184,75,.07)` | 1 | 琥珀金 |
| `rgba(242,184,75,.08)` | 1 | 琥珀金 |
| `rgba(242,184,75,.15)` | 1 | 琥珀金 |
| `rgba(242,184,75,.30)` | 1 | 琥珀金 |
| `rgba(242,184,75,.45)` | 1 | 琥珀金 |
| `rgba(242,184,75,.50)` | 1 | 琥珀金 |

### 9.5 rgba(#101828 基 16,24,40, alpha) — 深阴影族

| 原 rgba | 计数 | 建议 token |
|---|---|---|
| `rgba(16,24,40,.04)` | 2 | `--shadowSoft-4` |
| `rgba(16,24,40,.05)` | 6 | `--shadowSoft` |
| `rgba(16,24,40,.14)` | 1 | 合并 |
| `rgba(16,24,40,.30)` | 1 | 合并 |

### 9.6 rgba(#000000 基 — 通用遮罩/阴影

| 原 rgba | 计数 | 建议 token |
|---|---|---|
| `rgba(0,0,0,0)` | 9 | transparent，保留 |
| `rgba(0,0,0,.08)` | 1 | `--shadowSoft` 系列 |
| `rgba(0,0,0,.16)` | 2 | 合并 |
| `rgba(0,0,0,.20)` | 8 | 合并 |
| `rgba(0,0,0,.25)` | 1 | 合并 |
| `rgba(0,0,0,.30)` | 4 | `--shadowMid` |
| `rgba(0,0,0,.35)` | 2 | 合并 |
| `rgba(0,0,0,.40)` | 1 | 合并 |
| `rgba(0,0,0,.45)` | 1 | 合并 |
| `rgba(0,0,0,.50)` | 1 | 合并 |
| `rgba(0,0,0,.55)` | 2 | 合并 |
| `rgba(0,0,0,.60)` | 1 | `--maskStrong` |
| `rgba(0,0,0,.65)` | 1 | 合并 |
| `rgba(0,0,0,.70)` | 1 | 合并 |
| `rgba(0,0,0,.90)` | 1 | 保留（全屏遮罩） |

### 9.7 rgba(255,255,255,alpha) — 透明白

高频出现在 index.html 的顶部 hero 区域、徽章边框、glass morphism 效果。

建议：**新增 `--glass` 族**：
```css
--glass-97:rgba(255,255,255,.97);
--glass-94:rgba(255,255,255,.94);
--glass-90:rgba(255,255,255,.90);
--glass-86:rgba(255,255,255,.86);
--glass-85:rgba(255,255,255,.85);
--glass-82:rgba(255,255,255,.82);
--glass-80:rgba(255,255,255,.80);
--glass-76:rgba(255,255,255,.76);
--glass-70:rgba(255,255,255,.70);
--glass-45:rgba(255,255,255,.45);
--glass-40:rgba(255,255,255,.40);
--glass-35:rgba(255,255,255,.35);
--glass-28:rgba(255,255,255,.28);
--glass-26:rgba(255,255,255,.26);
--glass-25:rgba(255,255,255,.25);
--glass-22:rgba(255,255,255,.22);
--glass-18:rgba(255,255,255,.18);
--glass-16:rgba(255,255,255,.16);
--glass-14:rgba(255,255,255,.14);
--glass-09:rgba(255,255,255,.09);
--glass-08:rgba(255,255,255,.08);
--glass-07:rgba(255,255,255,.07);
--glass-06:rgba(255,255,255,.06);
--glass-05:rgba(255,255,255,.05);
--glass-03:rgba(255,255,255,.03);
--glass-02:rgba(255,255,255,.02);
```

**或者更精简**：实际使用中有意义的集中在 `.90 / .80 / .25 / .16` 附近四个档位，其余是过渡色，可以在 S2 替换脚本里做近似合并。

---

## 10. Token 补充清单（flow.css 需要新增）

### 10.1 语义色补充（必须）

```css
/* 品牌色补充 — 深/中/浅蓝阶 */
--brandDeep:#073d6c;        /* 深蓝黑，副标题强调 */
--brandMid:#3f8fd6;          /* 中等蓝，Canvas 坐标轴 */
--brandLight:#60a5fa;        /* 亮蓝 */
--brandSurface:#eaf2fa;      /* 品牌浅底 */
--brandLineSoft:#cfe0f0;     /* 品牌弱描边 */

/* OK 色补充 — 阶 */
--okLight:#3fa87a;           /* 浅绿 OK（dark 主题用） */
--okDot:#12a97a;             /* 在线状态点 */
--okBorder:#bfe6d7;          /* OK soft 描边 */
--okSurface:#e6f5ef;         /* OK 浅底 */

/* WARN 色补充（琥珀金/警告阶）— 最终决策见 §4 */
--warnLegacy:#e8b84a;        /* 琥珀金浅（若保留）*/
--warnDeep:#8a4d00;          /* 警告最深 */
--warnBorder:#f0ddb4;        /* warnSoft 描边 */
--warnSurface:#fdf4e3;       /* warn 浅底 */
--warnPeach:#ff9b7a;         /* 警告中的粉橙（决策待定）*/
--warnOrange:#fb923c;        /* 亮橙警告 */
--goldText:#3a2a06;          /* gold 按钮文字色 */

/* BAD 色补充 — 阶 */
--badLight:#d9564a;          /* 浅红 BAD（dark 主题用）*/
--badDeep:#a32c20;           /* 深红 BAD */
--badChart:#ff5a4a;          /* Canvas 绘图红 */
--badBorder:#f3c9c5;         /* badSoft 描边 */
--badSurface:#fdeceb;        /* BAD 浅底 */

/* 灰阶补充 */
--inkMid:#8a94a8;            /* ink2 和 ink3 之间 */
--inkDark:#2a3547;           /* 深 ink（Canvas 绘图文字）*/
--inkDarkText:#d8e0ea;       /* dark 主题下主文字 */
--wb-inkDark:#14181f;        /* workbench dark 色 */
```

### 10.2 rgba 补充（可选，S2 再定）

品牌/OK/BAD/WARN 各阶的 rgba 变体（§9 列出），建议 **不单独定义每个 alpha 的 token**，而是在 CSS 中用 `color-mix()` 或保留 rgba 字面值（rgba 替换 token 收益不大，因为 alpha 是独立维度）。

### 10.3 dark 主题全局 token（本阶段不做）

workbench.css 已有 8 套主题 token，但全局 `:root` 只有 light 一套。若要做全局 dark 主题，需要补充：
- `[data-scheme="dark"]` 下的 `--bg/--surface/--surface2/--surface3/--ink/--ink2/--ink3/--line/--line2/--brand/--brandSoft/--brandLine/--ok/--okSoft/--okBorder/--okSurface/--bad/--badSoft/--badBorder/--badSurface/--warn/--warnSoft` 全反转版本
- 本阶段 **不做**，因为 workbench.css 的 8 套主题已经覆盖 dark 需求，全局 dark 会和 workbench 主题重叠

---

## 11. 白名单汇总（替换脚本要跳过）

| 类别 | 范围 | 原因 |
|---|---|---|
| vendor | `vv-report\_shared\js\echarts.min.js` 全部 hex | 第三方压缩代码 |
| vendor | `vv-report\vv-report.html` 中 inline `<style>` 的 hex（如 `#111111`, `#233246`, `#38bdf8`, `#a78bfa` 等） | vv-report 自包含 |
| workbench 主题 token | workbench.css L15-140 的 `--wb-*:#xxx` 定义值 | 局部自洽 palette |
| workbench 深主题硬编码 | workbench.css L356-385 中 `[style*="background:#xxx"]` 属性选择器 | CSS 选择器不认 var() |
| type=color input | `<input type="color" value="#xxx">` | 浏览器不支持 var() 作 value |
| 渐变中间色（index.html） | L24 `#1a6fb8`, L37-38 `#0a3a63/#0b4f8a/#0e5c9f` 的 3 段渐变 | 可考虑 `color-mix` 但非必须 |
| Canvas 绘图色 | design.html L1591-1628 的 `ctx.fillStyle/strokeStyle='#xxx'` | **必须保留 hex 字面值**（不能直接写 var()；若要替换须用 getComputedStyle） |

---

## 12. S2 替换脚本替换规则（建议）

对每个业务 hex，按如下规则替换：

```
#0b4f8a  →  var(--brand)
#073d6c  →  var(--brandDeep)      [新增]
#131e2d  →  var(--ink)
#475a70  →  var(--ink2)
#8b99ab  →  var(--ink3)
#8a94a8  →  var(--inkMid)         [新增]
#e1e7ef  →  var(--line)
#cbd6e3  →  var(--line2)
#ffffff  →  var(--surface)
#f4f6f9  →  var(--bg)
#f8fafc  →  var(--surface2)
#eef2f7  →  var(--surface3)
#eaf2fa  →  var(--brandSurface)   [新增]
#cfe0f0  →  var(--brandLineSoft)  [新增]
#0d7a5a  →  var(--ok)
#3fa87a  →  var(--okLight)        [新增]
#0f7b5a  →  var(--ok)
#12a97a  →  var(--okDot)          [新增]
#bfe6d7  →  var(--okBorder)       [新增]
#e6f5ef  →  var(--okSurface)      [新增]
#0b5c44  →  var(--ok)             [或保留，视上下文]
#b42318  →  var(--bad)
#c0392b  →  var(--bad)
#d9564a  →  var(--badLight)       [新增]
#a32c20  →  var(--badDeep)        [新增]
#ff5a4a  →  var(--badChart)       [新增]
#f3c9c5  →  var(--badBorder)      [新增]
#fdeceb  →  var(--badSurface)     [新增]
#b5651d  →  var(--warn)
#a05a00  →  var(--warn)
#b8760a  →  var(--warn)
#e8b84a  →  var(--warnLegacy)     [或直接 → --warn 移除琥珀金 — 决策待定]
#e0b34c  →  var(--warnLegacy)     [同上]
#f2c265  →  var(--warn)           [建议彻底移除琥珀金]
#f0ddb4  →  var(--warnBorder)     [新增]
#fdf4e3  →  var(--warnSurface)    [新增]
#3f8fd6  →  var(--brandMid)       [新增]
#60a5fa  →  var(--brandLight)     [新增]
#3a2a06  →  var(--goldText)       [新增]
```

### 替换脚本注意事项

1. **属性选择器中的 hex（`[style*="background:#eaf2fa"]`）不替换** — CSS attribute selector 不认 var()
2. **`input type="color"` 的 value 属性不替换** — HTML 属性不支持 var()
3. **注释中的 hex 不替换** — 扫描时已过大部分
4. **`<script>` 标签内的字符串字面量 hex**：
   - Canvas `ctx.strokeStyle='#xxx'` — **必须保留 hex**（或用 `getComputedStyle` 动态读取 token）
   - 数据色 `['#ff5a4a','#60a5fa',...]` 数组 — **保留**（数据可视化动态控制色）
   - JS 里生成 HTML 字符串时用到的 hex — **可以替换**，如果那些 HTML 最终会被当作 CSS 解析（如 style attribute）
5. **简写 hex（#fff → #ffffff）**：替换脚本要先把 #fff/#000/#888/#ddd/#c44/#3a3 这类 3 字符简写展开成 6 字符再匹配

---

## 13. 统计汇总

| 类别 | hex 数量 | 处理方式 |
|---|---|---|
| 业务硬编码（需替换） | ~45 | S2 逐文件替换 |
| workbench 主题 token 定义 | ~180 | 保留不动 |
| echarts.min.js vendor | ~80 | 白名单 |
| vv-report inline style | ~20 | 白名单 |
| type=color input value | 0（当前都用 var()） | N/A |
| Canvas 绘图 / 数据色 | ~15 | 需单独规则（保留或 getComputedStyle） |
| rgba alpha 变体 | ~100 | 在 CSS 中保留 rgba 字面值，不做 token 化 |

**S2 替换脚本工作量估算**：
- 全局 grep hex 字面值（排除白名单）→ 约 600-800 处
- 其中真正替换的业务硬编码 → 约 350-450 处
- Canvas 绘图 / JS 字符串 → 约 80-120 处（需特殊处理）

---

*报告生成于 2026-12-01，扫描脚本见附录*
