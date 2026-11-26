# 第四章 · LangSmith 真 Trace 核验报告（2026-11-26）

> 数据来源：LangSmith `deepagents-course` 项目（session `d569be4c-e613-4b74-95b2-0acb75369cd0`）
> 取数方式：PAT（`lsv2_pt_`）经进程环境变量调用 `api.smith.langchain.com` API；**token 未写盘、未入库**，用完即 `unset`
> 核验对象：5 条 root trace（3 success / 2 error，与浏览器截图完全一致）

---

## 一、5 条 root trace 全景（真实 API 拉取）

| trace id（前 8 位） | 开始时间 | 状态 | 根因 | write_todos 次数 | 工具序列 |
|---|---|---|---|---|---|
| `01a1f459` | 15:07:55 | success | — | 待补 | 待补 |
| `01a1f471` | 15:33:35 | **error** | `OpenAIConnectionError('Connection error.')` | **0** | **空**（模型没连上，一次工具都没调） |
| `01a1f472` | 15:35:04 | success | — | 待补 | 待补 |
| `01a1f473` | 15:36:17 | **error** | `KeyboardInterrupt()`（用户手动中断） | 3 | `write_todos → internet_search ×3 → write_todos → internet_search ×2 → write_file → write_todos` |
| `01a1f475` | 15:37:59 | success | — | **4** | `write_todos → internet_search ×2 → write_todos → internet_search → write_todos → write_file → write_todos` |

---

## 二、完整运行选取：`01a1f475`（success，4 次 write_todos）

### 指标① todos 三态流转（真实 inputs）

5 个任务：`搜索 Deep Agents` / `搜索 Claude Agent SDK` / `搜索 OpenAI Codex SDK` / `整理写入本地笔记` / `综合对比撰写报告`

| write_todos | 时间 | 状态快照（completed / in_progress / pending） |
|---|---|---|
| #1 | 15:38:06 | 1 completed, **2 in_progress**, 2 pending |
| #2 | 15:38:13 | 2 completed, 1 in_progress, 2 pending |
| #3 | 15:38:16 | 3 completed, 1 in_progress, 1 pending |
| #4 | 15:38:23 | 4 completed, 1 in_progress, 0 pending（报告写作中） |

### ⚠️ 推翻旧结论：不是"每次恰好 1 个 in_progress"

我晚上 01:05 离线那次（5 次 write_todos）确实是**严格单 in_progress 单调流转**，但那条**只是某一次运行的个例**。真实 LangSmith trace `01a1f475` 的 **write_todos #1 里同时有 2 个 `in_progress`**（Claude SDK + Codex SDK）——因为这两个框架是**并行搜索**的，Agent 把两个都标成进行中。

**课程那句"三种状态是典型流转，不是框架强制执行的状态机"由此坐实**：TodoListMiddleware 只提供工具 + 状态字段 + 提示词，**不校验 in_progress 的数量，也不校验单调性**。多个 in_progress 完全合法。我此前写进复盘的"每次恰好 1 个 in_progress"属于**过度归纳**，本文件予以更正。

### 指标② 工具调用序列（Trace 中 run_type=tool）

频次：`write_todos ×4` + `internet_search ×3` + `write_file ×1` = 8 次工具调用。

时序揭示了"规划—执行—更新"的交织，不是"全规划完再全执行"：
```
15:38:06  write_todos(#1)        ← 规划（2 个并行 in_progress）
15:38:08  internet_search ×2     ← 并行搜 Deep Agents + Claude SDK
15:38:13  write_todos(#2)        ← 更新：前两个 completed
15:38:13  internet_search        ← 搜 Codex SDK
15:38:16  write_todos(#3)        ← 更新：三个搜索全 completed，转入写笔记
15:38:22  write_file             ← 落笔记
15:38:23  write_todos(#4)        ← 更新：转入写报告
```

### 指标③ 完成标记 vs 产物

**关键保留意见**：trace `01a1f475` 的 4 次 write_todos 里，**没有任何一次把第 5 个任务（`综合对比撰写报告`）标成 `completed`**——最后一次（15:38:23）它仍是 `in_progress`。root trace 状态是 `success`，但 `todos` 字段**未全勾**。

这正好是课程反复强调的判据的反例：**"清单全 completed" 不是 "任务成功" 的必要条件；反过来，root success 也不保证 todos 全 completed**。quality 要看最终报告产物，不能只看 `result.get("todos", [])`。

---

## 三、2 条 failed trace —— 真实"卡顿现场"

### `01a1f471`：`OpenAIConnectionError`（4 秒内失败）
- 15:33:35 → 15:33:39，**12 条 run，11 条 error**
- `write_todos` 调用 **0 次**，工具序列 **空**
- 报错渗透整条中间件链：`model / FilesystemMiddleware / SubAgentMiddleware / TodoListMiddleware / SummarizationMiddleware / AnthropicPromptCachingMiddleware` 全部 `OpenAIConnectionError`
- **教训**：模型连不上时，TodoListMiddleware 连规划都来不及做——**没有 pending 清单 ≠ 没启用，是运行根本没进到规划那一步**。这是"缺计划面板 ≠ 失败"的另一面。

### `01a1f473`：`KeyboardInterrupt`（用户手动中断）
- 15:36:17 → 15:36:41，94 条 run，11 条 error
- 3 次 write_todos，工具序列完整跑到 `write_file` 之后被掐断
- **最有价值的一屏**：write_todos #2 里出现了一个**课程示例里才有的动态新增项**——
  - #1 的 5 项：`搜索 Deep Agents` / `搜索 Claude SDK` / `搜索 Codex SDK` / `整理写入文件` / `撰写报告`
  - #2 变成：`3 项 completed` + **`[in_progress] 补充细节：Codex SDK 官方文档、Deep Agents 功能细节`**（**这是新插入的任务**） + `整理写入文件(pending)` + `撰写报告(pending)`
  - #3：`补充细节并整理笔记写入文件` 合并为一项 → `撰写报告(in_progress)`
- **教训**：这坐实了课程"模型可以根据新信息调整清单"——而且调整方式不是简单追加，还包含**合并 / 改写**。这是框架不强制状态机的直接证据，也是我离线那次没跑出来的路径。

---

## 四、"清单规划 vs 实际产物"对比（真实 trace 版）

| 维度 | 清单规划 | 实际产物 / Trace | 一致性 |
|---|---|---|---|
| 任务覆盖 | 搜索 3 框架 + 写笔记 + 写报告 | `internet_search ×3` + `write_file ×1` + root success | ✅ 覆盖 4/5 工具动作 |
| 状态流转 | pending → in_progress → completed | 允许**多 in_progress 并行**；允许**中途插入新任务**；允许**合并任务** | ✅ 非强制状态机 |
| 最终标记 | 期望全 completed | `01a1f475` 第 5 项停在 `in_progress`，root 却 success | ⚠️ 标记 ≠ 成功判据 |
| 异常路径 | 课程未展开 | `01a1f471` 0 规划；`01a1f473` 中断前 3 次规划 + 动态新增 | ✅ 补齐反例 |

---

## 五、挂账收口

1. ~~LangSmith 真 trace 未拉取~~ → **已拉全 5 条**（本报告）。
2. ~~2 条 failed 是黑盒~~ → **已定位**：一条连线失败（0 规划）、一条用户中断（3 次规划 + 动态新增任务）。
3. ~~"每次恰好 1 个 in_progress"~~ → **已更正**：真实 trace 出现双 in_progress，符合"非强制状态机"。
4. 仍挂账：`01a1f459` / `01a1f472` 两条 success trace 的逐条 todos 明细未展开（本轮选 `01a1f475` 作完整运行样本）；Checkpointer 跨次接续仍未验证。

---

## 六、安全记录

- PAT 只经 `LANGSMITH_PAT` 进程环境变量传入，脚本从 `os.environ` 读取，用完 `unset`
- 落盘的 `ch04_langsmith_runs.json` / `ch04_langsmith_todos_flow.json` / `ch04_langsmith_failed_traces.json` **均不含 token**
- IMA 环境与产物索引文件只记变量名与 key 类型，**不记任何 key 值**

*（本报告基于 2026-11-26 03:07 拉到的真实 API 数据）*
