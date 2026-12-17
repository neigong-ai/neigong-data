<div align="center">

# NeiGong-Data

**企业级开源智能问数、多格式文档知识库与原生 MCP 服务平台**

*基于 DeepSeek DSH（MIT）净室构建 · 统一打通只读 NL2SQL 语义层、原件页图级 RAG 与 Streamable HTTP MCP 开放服务*

[![License](https://img.shields.io/badge/License-Apache--2.0-18181b.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0-18181b.svg)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-18181b.svg)](https://www.postgresql.org/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%202025--03--26-2563eb.svg)](https://modelcontextprotocol.io/)
[![DSH Kernel](https://img.shields.io/badge/Kernel-DeepSeek%20DSH-10b981.svg)](https://github.com/neigong-ai/neigong-data)

**简体中文** | [English](./README_EN.md) | [结构化文档中心（01–08）](./docs/README.md)

</div>

---

## 为什么做 NeiGong-Data？

真实企业落地 AI 问数与知识问答时，常常被迫拼装三套割裂的系统——一套 NL2SQL 查表、一套 RAG 查制度、还要再写一堆胶水代码给外部 Agent 暴露接口，结果权限、脱敏、审计各自为政。

**NeiGong-Data** 将这三条链路收敛进一个**仅 20 张核心表、100% Apache-2.0 净室开源**的轻量生产平台：

- **同一轮对话兼得「数据 + 制度」**：问 *「华东大区预算执行率排第几？按公司制度预警红线是多少？」*，智能路由自动并行执行只读 SQL 与文档检索，一轮输出**交互图表、明细表、可复核 SQL 和原件高清页码引用**。
- **真正面向企业文档的摄取管线**：不止于 `pdftotext` 粗提取——支持 **PDF / Word (`.docx`/`.doc`) / PPT (`.pptx`/`.ppt`) / Excel (`.xlsx`/`.xls`) / HTML / Markdown** 后台异步解析、SHA-256 去重、表格完整性保护与跨段自动重复表头、**逐页高清原件图预览**，以及 **BM25 + Embedding 向量 + 章节目录三路 RRF 混合检索**。
- **开箱即用的原生 MCP Server**：每个发布组就是一个独立隔离授权的 **Streamable HTTP MCP Server**（JSON-RPC 2.0），复用数据源/知识库白名单与字段级脱敏护栏，**内功台、Octop、Cursor、Claude Desktop** 零代码即可一键挂载。
- **零密钥可启动，接真模型无缝增强**：内置确定性语义规划与混合检索引擎，零外部 API Key 即可完整跑通演示与测试；在后台填入 DeepSeek / OpenAI / 通义千问 / 智谱 / 本地 Ollama 后自动切换真逐字流式推理与向量召回。

---

## 产品界面一览

### 1. 智能混合问答工作台（同轮查数出图 + 文档原件页码溯源）
![智能混合问答工作台](./docs/screenshots/ask-hybrid.png)

### 2. 文档知识库与高清原件阅读器（章节目录 × 原件页图 × 可编辑检索分段）
![文档知识库原件阅读器](./docs/screenshots/knowledge-reader.png)

### 3. 原生 MCP 服务发布与在线 `tools/call` 调试中心
![原生 MCP 服务发布中心](./docs/screenshots/mcp-studio.png)

### 4. 系统管理与 ECharts Token 成本可观测大屏
![系统管理与成本可观测大屏](./docs/screenshots/admin-observability.png)

---

## 系统架构

![NeiGong-Data 系统架构](./docs/screenshots/architecture.jpg)

---

## 核心功能清单

| 模块 | 核心能力 |
| :--- | :--- |
| **智能混合问答** | 默认「智能混合」Auto 路由（也支持手动锁定仅问数/仅问文档）；SSE 实时工具调用轨迹与远端 LLM `stream: true` 真逐字流式；停止生成、多轮上下文追问、SQL 报错 2 轮自修复、对话内原地改 SQL 重跑；图表支持**柱状 / 折线 / 饼图一键切换与 PNG 导出**；点踩备注直接流入项目调优飞轮 |
| **数据源与语义治理** | 支持 **PostgreSQL / MySQL / SQLite / DuckDB** 及 **CSV / Excel 一键自动建库**；AI 可见表开关、10 行实时样本预览、**字段级 6 种脱敏规则**（明文 / 手机号 / 证件号 / 姓名 / 邮箱 / 仅聚合禁明细）与 **SQL 子查询级行级安全隔离（RLS，绑定内功台 `ee_jwt` 的 `dept`/`username`/`email`/`sub`，缺失身份属性强制 Fail-Closed）**；级联下拉式 MDL 表关联、业务指标在线试跑校验、Vanna SQL 样例、业务词典、口语消歧记忆、**带逐题耗时统计与一键控制台复现的批量回归评测题集**及只读 SQL 控制台 |
| **生产级文档知识库** | 支持 **PDF / Word (`.docx`/`.doc`) / PPT (`.pptx`/`.ppt`) / Excel (`.xlsx`/`.xls`) / HTML / Markdown** 拖拽批量上传；后台并发异步解析队列与实时进度条；SHA-256 同库去重与原件落盘下载；Word 标题与合并单元格表格还原、Excel 跨段自动重复表头、**LibreOffice + `pdftoppm` 逐页高清原件图预览**；自动检测扫描页并开放视觉模型（VLM）与外部 OCR（MinerU / Docling）扩展点；可配置语义/父子/滑窗分段与 Overlap；**BM25 + Embedding 向量 + 章节目录三路 RRF 融合检索**与透明得分命中测试 |
| **原生 MCP 服务发布** | 每个服务实例即独立授权的 **Streamable HTTP MCP Server**（`POST /api/mcp/v1/projects/:pid`，全量声明 `readOnlyHint=true`），支持 **发布组静态令牌** 与 **内功台 RS256 JWKS `ee_jwt` 实名保权（Fail-Closed 成员核权 + SQL 级 RLS 隔离）** 双模式；动态暴露 `ask_hybrid` / `ask_data` / `list_tables` / `list_metrics` / `run_readonly_sql` / `ask_doc` / `list_documents` / `search_documents`；内置在线 `tools/list` 探测与 `tools/call` 调试器、**内功台 / Octop / Cursor / Claude / cURL / Python MCP SDK** 一键配置复制、Token 轮换与调用审计日志 |
| **项目设置与系统治理** | 3 角色简洁项目 RBAC（项目管理员 / 项目维护者 / 只读成员）；**反馈调优飞轮**（支持人工纠偏 SQL 后沉淀为 Vanna 样例库、原子沉淀消歧记忆并自动闭环）；数据源密码与模型 API Key **AES-256-GCM 静态加密**；主流模型厂商预设模板与实时连通性测试；多维筛选全局会话浏览器；ECharts 每日 Token/调用趋势与按项目分布大屏 |

---

## 快速开始

### 方式一：Docker Compose 一键部署（推荐）

内置 Node 22、PostgreSQL 16、LibreOffice（Word/PPT 转页图）、`poppler-utils`（`pdftotext` / `pdftoppm`）及思源中文字体，开箱即用：

```bash
git clone https://github.com/neigong-ai/neigong-data.git
cd neigong-data

# 1. 启动 PostgreSQL 与 NeiGong-Data 服务
docker compose up -d --build

# 2. （首次运行）灌入示范数据：经营分析库 + 业务指标 + 制度知识库 + 默认 MCP 服务
docker compose exec neigong-data npm run seed:demo
```

打开浏览器访问：**http://127.0.0.1:8094**

### 方式二：本地源码启动

**环境要求**：Node.js `>= 22.0.0`、PostgreSQL `16+`；如需 Word/PPT/PDF 高清原件页图预览，推荐安装 `poppler` 与 `libreoffice`（macOS 可执行 `brew install poppler && brew install --cask libreoffice`）。

```bash
git clone https://github.com/neigong-ai/neigong-data.git
cd neigong-data

# 1. 安装依赖并构建前端
npm install
cd webui && npm install && npm run build && cd ..

# 2. 初始化数据库与示范数据
export NEIGONG_DATABASE_URL="postgresql://neigong:password@127.0.0.1:5432/neigong_data"
npm run seed:demo

# 3. 启动服务
npm start
```

### 默认演示账号

| 用户名 | 密码 | 角色 | 权限范围 |
| :--- | :--- | :--- | :--- |
| `admin` | `Admin@NeiGong2026!` | 系统管理员 + 项目管理员 | 全站管理、模型网关、成员与 MCP 发布 |
| `analyst` | `Analyst@NeiGong2026!` | 项目维护者 | 数据源接入、语义建模、文档知识库维护、智能问答 |
| `viewer` | `Viewer@NeiGong2026!` | 只读成员 | 智能问数、文档检索与原件查看 |

> **生产安全提示**：上线前请务必修改默认管理员密码，并通过环境变量设置独立的 `NEIGONG_JWT_SECRET` 与 `NEIGONG_SECRET_KEY`。

---

## 作为 MCP Server 接入外部 AI 客户端

在左侧进入 **「MCP 服务发布」** 创建或打开任意 MCP 服务实例，复制端点 URL 与 Bearer Token 即可零代码接入：

### 1. 接入内功台（DSH Neigong）—— 标准 MCP + 原生对话「智能问数台」

NeiGong-Data 可完全独立部署使用；当企业同时部署了 **内功台（DSH Neigong）** 时，只需在管理后台「企业连接」中将发布组登记为标准 Streamable HTTP MCP 服务，并启用官方插件 **`@dsh-neigong/data-app`**，员工即可在内功台原生聊天页里直接获得交互图表、只读 SQL 核验、制度引用展开与右侧栏数据地图/制度速查，**零密钥落地、权限与审计全链路走内功台企业网关**：

```json
{
  "name": "企业经营与制度 MCP",
  "transport": "streamable-http",
  "url": "http://127.0.0.1:8094/api/mcp/v1/projects/proj_enterprise_demo",
  "headers": {
    "Authorization": "Bearer ngk_demo_neigong_oss_2026"
  }
}
```

#### 内功台桌面端原生协同实景

![内功台原生对话内嵌交互图表与右侧数据地图](./docs/screenshots/neigong-chat-hybrid.png)

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>只读 SQL 核验 × 制度原文溯源</strong><br />
      <sub>对话内展开可复核只读 SQL 与制度原文条款，右侧栏同步提供制度混合检索与相关度评分。</sub><br /><br />
      <img src="./docs/screenshots/neigong-sql-knowledge.png" alt="内功台内只读 SQL 核验与制度混合检索" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>月度趋势图 × 授权表字段与脱敏地图</strong><br />
      <sub>对话流自动渲染月度营收趋势折线图，右侧「数据地图」查看授权表字段说明、脱敏护栏并一键发起分析。</sub><br /><br />
      <img src="./docs/screenshots/neigong-trend-atlas.png" alt="内功台内月度营收趋势折线图与数据地图字段查看" width="100%" />
    </td>
  </tr>
</table>

### 2. 接入 Cursor / Claude Desktop

```json
{
  "mcpServers": {
    "neigong-data": {
      "type": "http",
      "url": "http://127.0.0.1:8094/api/mcp/v1/projects/proj_enterprise_demo",
      "headers": {
        "Authorization": "Bearer ngk_demo_neigong_oss_2026"
      }
    }
  }
}
```

### 3. cURL 快速探测与调用（JSON-RPC 2.0）

```bash
# 探测当前 Token 授权的 MCP 工具列表
curl -X POST "http://127.0.0.1:8094/api/mcp/v1/projects/proj_enterprise_demo" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ngk_demo_neigong_oss_2026" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# 调用混合问答工具（同时查数据库 + 查制度文档）
curl -X POST "http://127.0.0.1:8094/api/mcp/v1/projects/proj_enterprise_demo" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ngk_demo_neigong_oss_2026" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"ask_hybrid","arguments":{"question":"华东大区已确认营收排名如何？预算预警红线是多少？"}}}'
```

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NEIGONG_DATABASE_URL` | —（必填） | PostgreSQL 连接串（亦兼容 `DATABASE_URL`） |
| `NEIGONG_HOST` | `127.0.0.1` | 监听地址（Docker 环境建议 `0.0.0.0`） |
| `NEIGONG_PORT` | `8094` | HTTP 服务端口 |
| `NEIGONG_JWT_SECRET` | 开发默认值 | JWT 登录令牌签名密钥（生产必填，建议 ≥32 字节） |
| `NEIGONG_SECRET_KEY` | 同 JWT 密钥 | AES-256-GCM 静态加密主密钥（加密数据源密码与模型 Key） |
| `NEIGONG_STORAGE_DIR` | `.local/uploads` | 上传原件、SQLite 文件与渲染原件页图的持久化目录 |
| `NEIGONG_PDFTOTEXT` | `pdftotext` | 可选：指定 `pdftotext` 可执行路径 |
| `NEIGONG_PDFTOPPM` | `pdftoppm` | 可选：指定 `pdftoppm` 可执行路径 |
| `NEIGONG_SOFFICE` | `soffice` | 可选：指定 LibreOffice `soffice` 可执行路径 |

---

## 目录结构

```text
neigong-data/
├── src/
│   ├── core/
│   │   ├── schema.js                  # 20 张 ng_* 核心表 DDL 与幂等迁移
│   │   ├── auth.js                    # JWT 认证与 3 角色项目 RBAC
│   │   ├── crypto.js                  # AES-256-GCM 静态加密与字段级脱敏引擎
│   │   ├── http.js                    # REST 路由分发与静态 SPA 托管
│   │   └── extensions.js              # 开放扩展注册契约
│   ├── engines/
│   │   ├── dsh-runtime.js             # DeepSeek DSH Agent 工具注册、混合路由与真流式引擎
│   │   ├── datasource.js              # PG/MySQL/SQLite/DuckDB 只读查询、元数据探测与表格建库
│   │   └── pageindex.js               # 多格式深度解析、原件页图渲染、智能分段与 RRF 混合检索
│   ├── api/
│   │   ├── auth-admin.js              # 用户、项目、模型连通性测试、会话审计与成本统计 API
│   │   ├── datasources-semantics.js   # 数据源、表语义/脱敏、MDL 关联/指标/样例/词典/评测 API
│   │   ├── knowledge-chat.js          # 异步解析队列、原件下载/页图、分段 CRUD、SSE 问答与反馈闭环
│   │   └── openapi.js                 # 原生 Streamable HTTP MCP Server (JSON-RPC 2.0) 与发布治理
│   └── server/
│       ├── host.js                    # Cordis 服务宿主组装
│       └── cli.js                     # CLI 启动入口
├── webui/                             # Vue 3 + Vite + Element Plus + ECharts 前端工作台
├── scripts/                           # 示范数据灌入 (seed-demo.js) 与本地启动脚本
├── test/                              # 端到端集成测试（真实 PG + DOCX/XLSX + MCP + 加密/脱敏）
├── docs/screenshots/                  # 产品真机截图
├── Dockerfile                         # 生产镜像（Node 22 + LibreOffice + Poppler + CJK 字体）
└── docker-compose.yml                 # 一键编排 PostgreSQL 16 + NeiGong-Data
```

---

## 开发与测试

```bash
# 运行完整端到端集成测试（需要本地可连 PostgreSQL 16，自动建临时测试库并清理）
NEIGONG_PG_PORT=55439 npm test

# 构建前端静态资源
npm run build:web
```

集成测试覆盖：20 表结构校验、DSH 原生工具注册、3 角色 RBAC、CSV 自动建 SQLite 库、只读 SQL 拦截、字段级脱敏、AES-256-GCM 密文落库、MDL 指标在线校验与批量评测、SSE 流式与多轮追问、原地 SQL 重跑、反馈闭环、真实 Word（标题+表格+PNG 渲染）异步入队、真实 Excel 合并单元格与跨段重复表头、SHA-256 去重、RRF 混合检索、原生 MCP `initialize`/`tools/list`/`tools/call` 与越权拦截（`-32003`）。

---

## 致谢与开源协议

NeiGong-Data 采用 **Apache License 2.0** 净室开源构建，致谢以下优秀开源项目与架构思想：

- [DeepSeek DSH & Cordis](https://github.com/deepseek-ai)（MIT）— Agent 运行时与插件宿主内核
- [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) — 开放式 Agent 工具互操作标准
- PageIndex / Wren MDL / Vanna — 分层文档目录索引与语义层 NL2SQL 设计理念

完整许可协议见 [LICENSE](./LICENSE)。欢迎提交 Issue 与 Pull Request！
