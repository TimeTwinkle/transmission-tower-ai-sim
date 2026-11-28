# 单一真源 · 启动说明

> 本目录是本仓库**唯一的站点真源**。UI 以 Node 黑黄版（site-v2）为基底，整合了蓝白版的工作模式/侧栏折叠与 tower-site-v3 的 Supabase 适配。
> 顶部导航栏的 **「⬢ Node 内核 / ☁ Supabase」** 开关可在两套计算后端间切换，选择记入 `localStorage.tower3d_backend`，刷新保持。
>
> **环境自适应（2026-11-28）**：内核启动时探测两个后端可用性（`window.__ENV__`）——
> - 资料站等纯静态环境探测不到本机 Node 内核 → **自动落到 Supabase**，Node 切换按钮置灰；
> - 本地 8123 有 Node server 时默认走 Node，两套都可用；
> - 当前后端不支持的功能按钮（审阅/辅助设计/扫描/数据标定等）自动置灰禁按，鼠标悬浮有说明，避免点击后报错；
> - 只读区（判据库/冻结证据链/生成器）在云端模式返回安全空结构，不再加载即红字。
> 不可用的后端按钮会 `disabled` 并加删除线，点击会被拦截并给出提示。
> **☁ Supabase 是兜底后端，保证永可用**：无论探测成功与否（含网络抖动/超时），按钮都不置灰、可随时切换；本机无 Node 或探测不确定时一律落到 Supabase，确保资料站始终可计算。只有 Node 按钮会按探测结果置灰。

## 目录内容

| 文件 | 作用 |
|---|---|
| `index.html` / `design.html` / `generator.html` / `reader.html` | 四个页面（要求解读 / 三维设计台 / 生成器解剖 / 原件逐页）|
| `backend.js` | 双后端切换内核的独立副本（发布版已内联到各 HTML，此文件仅供 Node server 端调试对照）|
| `pages/page-01..12.png` | 赛题原件逐页图 |
| `original.pdf` / `original.docx` | 赛题原件 |
| `vv-report/` | V&V 验证报告页 |

## 两种启动方式

### 方式 A：Node 内核模式（完整本地计算，推荐开发时用）

让 Node server 直接以本目录为静态根，后端 API 由同一 server 提供（`/api/solve`、`/api/design/*` 等全部可用）：

```bash
# 在项目根目录
PUBLIC_DIR=single-source PORT=8123 node server/index.js
# Windows PowerShell:
#   $env:PUBLIC_DIR='single-source'; $env:PORT=8123; node server/index.js
```

打开 `http://127.0.0.1:8123/design.html`，顶部开关选 **⬢ Node 内核**。此模式下 23 个 `/api/*` 接口全部由本地内核真实计算。

### 方式 B：Supabase 云模式（纯静态，可发布到资料站）

把本目录作为纯静态站点发布（无需 Node server）。顶部开关选 **☁ Supabase**，所有 `/api/*` 经内联 bridge 映射到 Supabase Edge Functions：

- `tower-solve`（health / solve / simulate）— 结构计算
- `tower-read` — 要求解读 LLM
- `tower-extract` — 计算书结构化抽取
- `tower-intake` — 分批读图（待部署确认）
- 全部零密钥直调（`--no-verify-jwt`）

> 说明：审阅/应用建议/自动设计/参数扫描/C-3 冻结证据链/OCR 等高级功能当前仅 Node 内核提供；Supabase 模式下这些按钮**自动置灰禁按**（悬浮说明原因），不再触发报错。只读接口降级为安全空结构，页面正常显示空态。

## 契约原则

页面里所有 `/api/*` 调用保持 **Node 版字段契约不变**。切换后端只改路由前缀，不改任何业务代码——这是 site-v2 源码里预留的设计意图，本真源严格遵循。

## 验收记录

2026-11-28 用 headless Chrome（CDP）实渲染验收：

- 四页全部渲染成功、零 JS 错误、零 `data-page-node-id` 注入脏标记
- 后端开关在四页均存在（2 个按钮）、内核就绪标志 `__BACKEND_READY__`
- Node 模式 `/api/health` 走同源相对路径；Supabase 模式被 bridge 拦截
- 点击切换后 `__BACKEND__` / `localStorage` / 顶栏标签三者联动正确

2026-11-28 环境自适应补充验收（CDP，两场景各隔离 localStorage）：

- 静态无 Node：`__ENV__={node:false,supabase:true}` → 自动落 Supabase、Node 按钮 disabled、5 个 Node-only 按钮置灰 — PASS
- 本地有 Node：`__ENV__={node:true}` → 默认 Node、所有按钮恢复可用 — PASS
- 四页内核均就位（`__BACKEND_READY__` / `__ENV__` / 切换开关全 True）

原始备份：`back-up/整合前_20261128_132135/`；环境改造前备份：`back-up/环境探测改造前_20261128_143048/`
