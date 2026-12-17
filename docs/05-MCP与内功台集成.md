# 05 · MCP 服务与内功台集成

## 1. 原生 Streamable HTTP MCP Server（`src/api/openapi.js`）

- 端点：`POST /api/mcp/v1/projects/:projectId`（JSON-RPC 2.0，支持 `initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`）。
- 鉴权（双模式支持）：
  1. **发布组静态令牌**：`Authorization: Bearer <publish_group_api_key>` 或 `X-API-Key`，按发布组细粒度隔离数据源、知识库与工具域（越权返回 `-32003`）；
  2. **内功台 `ee_jwt` 实名保权（RS256 JWKS，`src/core/ee-jwt.js`）**：配置 `NEIGONG_EE_ISSUER` 与 `NEIGONG_EE_AUDIENCE`（默认 `neigong-data`）后，自动拉取 `${NEIGONG_EE_ISSUER}/.well-known/jwks.json` 验签；`sub=system` 系统发现令牌仅允许 `initialize` 与 `tools/list`（禁止 `tools/call`）；真实员工令牌实时校验 `ng_users.is_active` 与 `ng_project_members` 项目成员归属（Fail-Closed，未匹配或停用立即返回 `-32003`），并将用量与审计精确归因到真实员工账号。
- 暴露工具：
  - **严格只读查询与元信息（`annotations.readOnlyHint: true`）**：`ask_hybrid`、`ask_data`、`list_tables`、`list_metrics`、`run_readonly_sql`、`ask_doc`、`list_documents`、`search_documents`；
  - **反馈飞轮回流（`annotations.readOnlyHint: false, destructiveHint: false`）**：`submit_feedback`（仅记录问数点赞/点踩纠偏到 `NeiGong-Data` 语义层调优飞轮，不写入任何业务数据库）。
- **SQL 级行级安全隔离（Row-Level Security，`src/engines/rls.js`）**：管理员可在「数据源 → 表与字段 → 标注与预览」中为任意物理表配置 `rls_column`（隔离物理列）、`rls_claim`（绑定的 `ee_jwt` 身份属性：`dept`/`username`/`email`/`sub`）及 `rls_bypass_admin`（是否允许管理员查看全量）。经 `ee_jwt` 调用 `run_readonly_sql`、`ask_data`、`ask_hybrid` 时，引擎在 SQL 执行前以子查询重写方式注入过滤条件（确保 `SUM`/`COUNT`/`GROUP BY` 等聚合统计也无法越权泄露），缺失身份属性或尝试逗号隐式连接绕过时强制 Fail-Closed 返回 `-32003`。

## 2. 接入内功台统一入口（`@dsh-neigong/data-app`）

- `NeiGong-Data` 独立部署运行，管理员在内功台后台「企业连接」中点击官方快捷模板 **「接入 NeiGong-Data」** 即可自动预填 MCP 端点、`ee_jwt` 实名保权与 `dept` 声明，并按部门/角色授权。
- 内功台端安装原生插件 [`@dsh-neigong/data-app`](https://github.com/neigong-ai/dsh-neigong/tree/main/platform/extensions/official/data-app)，自动从 `ctx.tools` 发现获批连接，提供 `/data` 斜杠命令、原生对话内嵌交互图表/引用卡与右侧「智能问数台」画布。

## 3. 作为引擎被垂直应用复用

垂直行业系统（如 [NeiGong-HR](https://github.com/neigong-ai/neigong-hr)）支持两种方式复用 `NeiGong-Data`：
1. **包级内嵌**：通过 `neigong-data` 导出的 `createHost`、`ensureCoreSchema`、`parseDocument`、`hybridRankChunks`、`runReadOnlyQuery` 构建独立单服务；
2. **远端 MCP 代理**：直接调用独立部署的 `NeiGong-Data` Streamable HTTP MCP 接口。
