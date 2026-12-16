# 05 · MCP 服务与内功台集成

## 1. 原生 Streamable HTTP MCP Server（`src/api/openapi.js`）

- 端点：`POST /api/mcp/v1/projects/:projectId`（JSON-RPC 2.0，支持 `initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`）。
- 鉴权（双模式支持）：
  1. **发布组静态令牌**：`Authorization: Bearer <publish_group_api_key>` 或 `X-API-Key`，按发布组细粒度隔离数据源、知识库与工具域（越权返回 `-32003`）；
  2. **内功台 `ee_jwt` 实名保权（RS256 JWKS，`src/core/ee-jwt.js`）**：配置 `NEIGONG_EE_ISSUER` 与 `NEIGONG_EE_AUDIENCE`（默认 `neigong-data`）后，自动拉取 `${NEIGONG_EE_ISSUER}/.well-known/jwks.json` 验签；`sub=system` 系统发现令牌仅允许 `initialize` 与 `tools/list`（禁止 `tools/call`）；真实员工令牌实时校验 `ng_users.is_active` 与 `ng_project_members` 项目成员归属（Fail-Closed，未匹配或停用立即返回 `-32003`），并将用量与审计精确归因到真实员工账号。
- 暴露工具（全量声明 `annotations.readOnlyHint: true`）：`ask_hybrid`、`ask_data`、`list_tables`、`list_metrics`、`run_readonly_sql`、`ask_doc`、`list_documents`、`search_documents`。

## 2. 接入内功台统一入口（`@dsh-neigong/data-app`）

- `NeiGong-Data` 独立部署运行，管理员在内功台后台「企业连接」中将其 MCP 端点登记为企业连接并按部门/角色授权。
- 内功台端安装原生插件 [`@dsh-neigong/data-app`](https://github.com/neigong-ai/dsh-neigong/tree/main/platform/extensions/official/data-app)，自动从 `ctx.tools` 发现获批连接，提供 `/data` 斜杠命令、原生对话内嵌交互图表/引用卡与右侧「智能问数台」画布。

## 3. 作为引擎被垂直应用复用

垂直行业系统（如 [NeiGong-HR](https://github.com/neigong-ai/neigong-hr)）支持两种方式复用 `NeiGong-Data`：
1. **包级内嵌**：通过 `neigong-data` 导出的 `createHost`、`ensureCoreSchema`、`parseDocument`、`hybridRankChunks`、`runReadOnlyQuery` 构建独立单服务；
2. **远端 MCP 代理**：直接调用独立部署的 `NeiGong-Data` Streamable HTTP MCP 接口。
