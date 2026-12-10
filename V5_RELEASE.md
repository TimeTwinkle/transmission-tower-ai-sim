# V5 发布锁定清单（入库版）

> 仓库根的唯一 V5 版本锁定文件。完整快照说明见 `release/v5/MANIFEST.md`（产物目录，不入库）。
> 维护边界见 `AGENTS.md` §0（核心维护目录 + 五条战线 + 部署单元）。

**版本**：V5
**Git 基线**：分支 `main` · HEAD `86292a5`（`tag v0.2` = "V5 · v0.2 发布批"）
**快照口径**：当前工作区（含 HEAD 之后未提交改动）
**发布状态**：未发布（未 commit / 未 push / 未打 tag / 未建 Release）
**物理快照**：`release/v5/`（235 文件 / 15.64 MB，本地可重建，不入 git）

---

## 一、V5 发布源（5 个单元，与仓库根同名）

| 单元 | 路径 | 文件数 / 大小 | 部署去向 |
|---|---|---|---|
| 前端真源 | `single-source/` | 41 / 8.64 MB | 静态托管 |
| 云端函数 | `supabase/functions/` | 18 / 0.39 MB（10 个） | Supabase Edge Functions |
| 双端契约 | `shared/` | 3 | 随 tower-extract / tower-commit 部署 |
| 本地服务 | `server/` | 136 / 6.25 MB | 本地 Node（开发/自验） |
| 验证脚本 | `tools/` | 35 / 0.34 MB | 不部署，回归用 |
| 启动入口 | `package.json / start.js / shim.js / .env.example` | 4 | 本地 |

**不纳入 V5**：`archive/` `.screenshots/` `.trae-html-share-packages/` `site-v2/` `review/` `back-up/` `tower_versions/` `node_modules/` 根级 `pages/`、根目录散落 .md、真实 `.env`。

---

## 二、五条战线校验（V5 快照内实测，2026-12-05）

| 战线 | 命令 | 结果 |
|---|---|---|
| L1 前端语法 | `node tools/check-inline-js.cjs single-source/design.html` | 11 blocks 0 failed（index 5/0） |
| L2 本地内核 | `node tools/check-kernel.js` | 61 通过 / 0 失败 |
| L3 内核数值 | `node tools/_solve_core_smoke.mjs supabase/functions/tower-solve/core.mjs --v1` | hang=500 / disp=1.21271 / σ=6.9758 / C-3 控制 |
| L4 双端契约 | `node tools/check-cloud-fallback.cjs` | PASS（2362 chars） |
| L5 数据参考 | `node tools/check-reference.js` | 6判据 / 11包络 / 9截面 / 3工况 |

快照逐文件校验：`CHECKSUMS.sha256` 235 文件，**异常 0**。

---

## 三、部署步骤（发布时执行，本次不做）

```text
1) node tools/sync-cloud-fallback.cjs           # shared ↔ supabase 副本逐字一致
2) 部署 supabase/functions/<name>/ × 10          # tower-solve 为核心
3) node tools/_solve_cloud_e2e.mjs              # 云端 200 + 数值逐位一致
4) node tools/check-inline-js.cjs single-source/design.html  # 4 页
5) 静态发布 single-source/ 整目录
6) CHECKSUMS 全绿 → 打包 release/v5 → GitHub Release 附件 → 打 tag
```

---

## 四、已知边界（发布前必须知道）

1. **`supabase/` 当前被 `.gitignore` 排除**（含云端 10 函数源码）。若 GitHub 仓库要公开云端源码，需移除该条或加例外；否则云端源码只随 Release zip 附件分发。
2. **`release/` 已加入 `.gitignore`**（产物不入库），V5 快照随 Release 附件分发；版本锁定以本文件为准。
3. 本快照含 `tag v0.2` 之后的未提交改动，≠ `v0.2` 内容。
