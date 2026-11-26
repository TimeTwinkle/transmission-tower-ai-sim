# 云端部署说明（CLOUD_DEPLOY.md）

适用对象：要把本验证台部署到**公网云环境**（容器平台 / PaaS / 云服务器）的部署者。
本地双击、局域网、花生壳临时隧道都不属于本文档范围。

---

## 1. 这个包是什么

一个**单端口、零 npm 依赖**的 Node.js 应用：

- `server/index.js` 同时提供静态页面（`public/`）和全部计算 API（`/api/*`），因此**只需暴露一个端口**。
- 所有响应量、公式、有限元求解、识别验收都在服务端 `server/core/` 与 `server/intake/` 计算；浏览器只发 fetch、只呈现。
- 不需要 Python / numpy、不需要数据库、不需要对象存储、不需要构建步骤。
- Node ≥ 18（推荐 20 LTS）。

## 2. 一键启动

```bash
# 解压 ZIP 后，进入含 package.json 的目录
npm start
# 等价于：node server/index.js
```

默认监听 `0.0.0.0:3124`。云平台注入 `PORT` 后自动改端口：

```bash
PORT=8080 npm start       # Linux/macOS
$env:PORT=8080; npm start # Windows PowerShell
```

启动后检查：

```bash
curl http://127.0.0.1:3124/api/health
# {"ok":true,"service":"node-compute",...}
```

浏览器打开 `http://<公网地址>/` 即可看到验证台。

## 3. 各平台怎么配

| 平台 | Build 命令 | Start 命令 | 端口 | 备注 |
|---|---|---|---|---|
| Railway | 不需要 | `npm start` | 自动注入 `PORT` | 零依赖，无需 Dockerfile |
| Render | 不需要 | `node server/index.js` | 自动注入 `PORT` | Web Service，类型选 Node |
| Fly.io | 不需要 | `npm start` | 内部 8080 | 用 `fly launch` 生成配置 |
| 腾讯云 CloudBase / 云托管 | 不需要 | `npm start` | 注入 `PORT` | 单端口直接映射 |
| 阿里云 SAE / ACK | 不需要 | `npm start` | 注入 `PORT` | 健康检查填 `/api/health` |
| Docker / 自建服务器 | 不需要 | `node server/index.js` | 自行映射 | 见下方 Dockerfile |

Dockerfile（可选，同样零依赖）：

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY . .
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "server/index.js"]
```

## 4. 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3124` | 服务监听端口，云平台通常自动注入 |
| `HOST` | `0.0.0.0` | 监听地址；**云端必须保持 0.0.0.0**，本地调试可设 `127.0.0.1` |
| `MIDAS_API_KEY` | 空 | 可选：Midas MCP 适配器密钥。**不写进代码、不进日志、不进前端**；未配置时健康接口如实标注未启用，不影响默认公式内核 |
| `MIDAS_API_URL` | 空 | 可选：Midas 端点地址，同上 |

## 5. 上传与文件处理

- 支持 `.docx / .txt / .md / .dxf / .csv / .log`，单文件上限 **25MB**（`readBody` 请求体上限 30MB）。
- `.docx` 由服务端用 Node 内置 `zlib` 解析 `word/document.xml`，**不依赖 python-docx、不联网、不落盘**。
- 上传的字节只在内存中解析成文本，请求结束即释放；服务端**不保存用户文件**。
- 识别验收不通过时明确拒绝、列出理由，不会放行到验算。

## 6. 验收自检（云端部署后建议跑）

```bash
curl https://<你的域名>/api/health
curl https://<你的域名>/api/product
curl -X POST https://<你的域名>/api/intake/extract \
  -H 'Content-Type: application/json' \
  -d '{"filename":"t.txt","base64":"5qC45p2h5byA5aeL"}'
```

仓库内还带测试脚本（本地跑，需 Chrome 的仅 E2E 两项）：

```bash
npm run test:upload   # 上传链路（docx/txt/拒绝）
npm run test:intake   # 识别验收门正反例
npm run test:api      # 全 API 冒烟
```

## 7. 数据边界与诚信口径（部署者须知）

- 内置基线案例**未经实物压载与材料试验**，仅在委托方缺资料时供流程预览，不作验算依据；页面多处显式标注。
- 偏差表实测列留空，**不以计算值替代实测数据**。
- 平台对输入资料做结构类型、字段完整性、量级口径三道验收门，任何文件都能上传但**不是任何文件都能通过**。
- 部署者不得移除或改写上述声明与验收逻辑。

## 8. 目录里其它内容是什么

- `core/`、`adapters/`、`build_html.py`、`index.html`、`data/embedded.js` 等：v0.3 静态版历史档案与 Python 交叉校验实现，**云端运行不需要**，保留供追溯与逐位对照。
- `records/`、`docs/`、`DELIVERY.md`、`REPRODUCE.md`、`ARCHITECTURE.md`、`API.md`：过程记录与交付文档。
- `server/`：v2.0 唯一运行时计算真身。
- `public/`：唯一前端交互层。
- `附件资料/`：需求书、参考包、原始参赛 zip，仅供查阅，不参与运行。
