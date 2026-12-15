# NeiGong-Data

**Apache-2.0 开源智能问数、企业文档知识库与原生 MCP 服务平台**

基于 DeepSeek DSH（MIT）内核打造的净室开源数据与知识底座：在一个统一工作台中打通 **只读 NL2SQL 语义层（MDL + Vanna）**、**多格式深度文档解析与原件页图溯源**、**字段级数据脱敏** 与 **原生 Streamable HTTP MCP 服务发布**。

## 核心能力

- **智能混合问答（Auto 路由 + SSE 流式推理）**：自动判断问数、问文档或并行复合分析；支持多轮追问、SQL 报错自修复、对话内原地改 SQL 重跑、图表类型切换（柱状/折线/饼图）与 PNG 导出。
- **多源数据库 + 语义建模与脱敏治理**：支持 PostgreSQL / MySQL / SQLite / DuckDB 及 CSV/Excel 一键建库；支持表与字段中文标注、**字段级脱敏规则**（手机号/证件号/姓名/邮箱/仅聚合禁明细）、MDL 表关系、业务指标在线校验、Vanna SQL 样例沉淀、词典/消歧记忆与回归评测集。
- **生产级文档知识库**：支持 PDF / Word (`.docx`/`.doc`) / PPT (`.pptx`/`.ppt`) / Excel (`.xlsx`/`.xls`) / HTML / Markdown 后台异步队列解析、SHA-256 去重、原件落盘下载、**逐页高清原件图预览**、表格完整性保护与跨段自动重复表头、可配置分段策略，以及 **BM25 + Embedding 向量 + 章节目录三路 RRF 混合检索**。
- **原生 MCP 服务发布**：每个发布组即一个隔离授权的 Streamable HTTP MCP Server（`POST /api/mcp/v1/projects/:pid`，JSON-RPC 2.0 `initialize` / `tools/list` / `tools/call`），按白名单限定数据源与知识库范围，提供在线工具调试、内功台/Octop/Cursor/Python 一键配置与调用审计。
- **安全与可观测性**：三角色简洁项目 RBAC（项目管理员 / 项目维护者 / 只读成员）、AES-256-GCM 数据源密码与模型 API Key 静态加密、后台会话浏览器与 ECharts Token 成本趋势大屏。

## 快速启动

### 方式一：Docker Compose 一键部署（推荐）

```bash
docker compose up -d --build
# 初始化示例数据（首次运行）
docker compose exec neigong-data npm run seed:demo
```

访问 `http://127.0.0.1:8094`（默认演示管理员：`admin` / `Admin@NeiGong2026!`）。

### 方式二：本地源码运行（Node.js >= 22 + PostgreSQL 16）

```bash
npm install
cd webui && npm install && npm run build && cd ..
NEIGONG_DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/neigong_data" npm run seed:demo
NEIGONG_DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/neigong_data" npm start
```

## 运行自动化测试

```bash
npm test
```

## 开源协议

[Apache-2.0](LICENSE)
