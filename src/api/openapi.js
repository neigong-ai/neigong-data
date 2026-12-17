import { randomBytes, randomUUID } from 'node:crypto';
import { ok, fail, readJsonBody, sendJson } from '../core/http.js';
import { getEeJwtConfig, extractEeJwtCandidate, looksLikeJwt, verifyEeJwt } from '../core/ee-jwt.js';

function makeApiKey() {
  return `ngk_${randomBytes(20).toString('hex')}`;
}

function asStringArray(val, fallback = []) {
  if (!Array.isArray(val)) return fallback;
  return val.map((v) => String(v || '').trim()).filter(Boolean);
}

export function createOpenApiPlugin({ pool }) {
  return {
    name: 'neigong-data-api-openapi',
    inject: ['httpRoutes', 'identity', 'neigongAgent'],
    apply(ctx) {
      const reg = (m, p, h) => ctx.effect(() => ctx.httpRoutes.register(m, p, h), `api.openapi.${m}.${p}`);

      const authenticatePublishKey = async (req, projectId) => {
        const xKey = req.headers['x-api-key'];
        const auth = String(req.headers.authorization || '');
        const bearerKey = /^Bearer\s+(ngk_[^\s]+)$/i.exec(auth)?.[1];
        const apiKey = String(xKey || bearerKey || '').trim();
        if (!apiKey) throw Object.assign(new Error('缺少 OpenAPI Key（X-API-Key 或 Bearer ngk_...）'), { status: 401 });
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_publish_groups WHERE api_key=$1 AND project_id=$2 AND is_enabled=TRUE LIMIT 1`,
          [apiKey, projectId],
        );
        if (!rows.length) throw Object.assign(new Error('无效或已停用的 OpenAPI 发布组凭证'), { status: 403 });
        return rows[0];
      };

      // ---- Publish Group Management ----
      reg('GET', '/api/projects/:projectId/publish-groups', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_publish_groups WHERE project_id=$1 ORDER BY created_at DESC`,
          [p.projectId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/publish-groups', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const name = String(b.name || '').trim();
        if (!name) return fail(res, 422, '请输入发布组名称');
        const modes = asStringArray(b.allowed_modes, ['ask_data', 'ask_doc']);
        if (!modes.length) return fail(res, 422, '请至少开启一种能力模式（问数据或问文档）');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_publish_groups
             (id, project_id, name, description, api_key, allowed_modes_json, bound_datasource_ids_json, bound_kb_ids_json, is_enabled, created_by)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10) RETURNING *`,
          [
            randomUUID(),
            p.projectId,
            name,
            b.description || '',
            makeApiKey(),
            JSON.stringify(modes),
            JSON.stringify(asStringArray(b.bound_datasource_ids)),
            JSON.stringify(asStringArray(b.bound_kb_ids)),
            typeof b.is_enabled === 'boolean' ? b.is_enabled : true,
            principal.userId,
          ],
        );
        ok(res, rows[0], '发布组已创建');
      });

      reg('PUT', '/api/projects/:projectId/publish-groups/:groupId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const { rows } = await pool.query(
          `UPDATE public.ng_publish_groups
           SET name=COALESCE($3, name),
               description=COALESCE($4, description),
               allowed_modes_json=COALESCE($5::jsonb, allowed_modes_json),
               bound_datasource_ids_json=COALESCE($6::jsonb, bound_datasource_ids_json),
               bound_kb_ids_json=COALESCE($7::jsonb, bound_kb_ids_json),
               is_enabled=COALESCE($8, is_enabled),
               updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [
            p.groupId,
            p.projectId,
            b.name ?? null,
            b.description ?? null,
            Array.isArray(b.allowed_modes) ? JSON.stringify(asStringArray(b.allowed_modes)) : null,
            Array.isArray(b.bound_datasource_ids) ? JSON.stringify(asStringArray(b.bound_datasource_ids)) : null,
            Array.isArray(b.bound_kb_ids) ? JSON.stringify(asStringArray(b.bound_kb_ids)) : null,
            typeof b.is_enabled === 'boolean' ? b.is_enabled : null,
          ],
        );
        if (!rows.length) return fail(res, 404, '发布组不存在');
        ok(res, rows[0], '发布组配置已更新');
      });

      reg('POST', '/api/projects/:projectId/publish-groups/:groupId/rotate-key', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(
          `UPDATE public.ng_publish_groups SET api_key=$3, updated_at=NOW() WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.groupId, p.projectId, makeApiKey()],
        );
        if (!rows.length) return fail(res, 404, '发布组不存在');
        ok(res, rows[0], 'API Key 已轮换');
      });

      reg('DELETE', '/api/projects/:projectId/publish-groups/:groupId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_publish_groups WHERE id=$1 AND project_id=$2`, [p.groupId, p.projectId]);
        ok(res, null, '发布组已删除');
      });

      reg('GET', '/api/projects/:projectId/publish-groups/:groupId/logs', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(
          `SELECT id, model_name, operation, prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd, created_at
           FROM public.ng_llm_usage
           WHERE project_id=$1 AND (operation LIKE $2 OR operation LIKE $3)
           ORDER BY created_at DESC LIMIT 30`,
          [p.projectId, `mcp:${p.groupId}:%`, `openapi:${p.groupId}:%`],
        );
        ok(res, rows);
      });

      // ---- OpenAPI 3.1 Spec ----
      reg('GET', '/api/projects/:projectId/openapi.json', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        sendJson(res, 200, {
          openapi: '3.1.0',
          info: {
            title: 'NeiGong-Data OpenAPI v1',
            version: '1.0.0',
            description: '只读智能问数（MDL/Vanna）与 PageIndex 文档问答开放接口，支持按发布组细粒度授权数据源与知识库范围。',
          },
          components: {
            securitySchemes: {
              ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
            },
          },
          security: [{ ApiKeyAuth: [] }],
          paths: {
            [`/api/openapi/v1/projects/${p.projectId}/sources`]: {
              get: { summary: '列出当前发布组已授权访问的数据源与知识库', responses: { 200: { description: 'OK' } } },
            },
            [`/api/openapi/v1/projects/${p.projectId}/ask`]: {
              post: {
                summary: '发起只读问数（ask_data）或 PageIndex 文档问答（ask_doc）',
                requestBody: {
                  required: true,
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['question'],
                        properties: {
                          mode: { type: 'string', enum: ['ask_data', 'ask_doc'], default: 'ask_data' },
                          question: { type: 'string' },
                          target_id: { type: 'string', description: '可选数据源 ID 或知识库 ID（必须在发布组授权范围内）' },
                        },
                      },
                    },
                  },
                },
                responses: { 200: { description: 'OK' }, 403: { description: 'Forbidden (越权访问未授权数据源/模式)' } },
              },
            },
          },
        });
      });

      // ---- External OpenAPI v1 Endpoints (Strictly Enforcing Bound Scope) ----
      reg('GET', '/api/openapi/v1/projects/:projectId/sources', async (req, res, p) => {
        const group = await authenticatePublishKey(req, p.projectId);
        const allowedModes = asStringArray(group.allowed_modes_json, ['ask_data', 'ask_doc']);
        const boundDs = asStringArray(group.bound_datasource_ids_json);
        const boundKbs = asStringArray(group.bound_kb_ids_json);

        const [ds, kbs] = await Promise.all([
          allowedModes.includes('ask_data')
            ? pool.query(
                `SELECT id, name, db_type, description FROM public.ng_datasources
                 WHERE project_id=$1 AND (cardinality($2::text[]) = 0 OR id = ANY($2::text[]))
                 ORDER BY created_at ASC`,
                [p.projectId, boundDs],
              )
            : Promise.resolve({ rows: [] }),
          allowedModes.includes('ask_doc')
            ? pool.query(
                `SELECT id, name, description, parse_strategy FROM public.ng_knowledge_bases
                 WHERE project_id=$1 AND (cardinality($2::text[]) = 0 OR id = ANY($2::text[]))
                 ORDER BY created_at ASC`,
                [p.projectId, boundKbs],
              )
            : Promise.resolve({ rows: [] }),
        ]);

        await pool.query(`UPDATE public.ng_publish_groups SET call_count=call_count+1, last_called_at=NOW() WHERE id=$1`, [group.id]);
        ok(res, {
          publish_group: group.name,
          allowed_modes: allowedModes,
          datasources: ds.rows,
          knowledge_bases: kbs.rows,
        });
      });

      reg('POST', '/api/openapi/v1/projects/:projectId/ask', async (req, res, p) => {
        const started = Date.now();
        const group = await authenticatePublishKey(req, p.projectId);
        const b = await readJsonBody(req);
        const question = String(b.question || '').trim();
        const mode = b.mode === 'ask_doc' ? 'ask_doc' : 'ask_data';
        if (!question) return fail(res, 422, 'question 不能为空');

        const allowedModes = asStringArray(group.allowed_modes_json, ['ask_data', 'ask_doc']);
        if (!allowedModes.includes(mode)) {
          return fail(res, 403, `当前发布组「${group.name}」未授权 ${mode} 模式`);
        }

        const boundDs = asStringArray(group.bound_datasource_ids_json);
        const boundKbs = asStringArray(group.bound_kb_ids_json);
        let targetId = b.target_id ? String(b.target_id).trim() : null;

        if (mode === 'ask_data' && boundDs.length > 0) {
          if (targetId && !boundDs.includes(targetId)) {
            return fail(res, 403, `目标数据源 (${targetId}) 不在发布组「${group.name}」的授权范围内`);
          }
          if (!targetId) targetId = boundDs[0];
        }
        if (mode === 'ask_doc' && boundKbs.length > 0) {
          if (targetId && !boundKbs.includes(targetId)) {
            return fail(res, 403, `目标知识库 (${targetId}) 不在发布组「${group.name}」的授权范围内`);
          }
          if (!targetId) targetId = boundKbs[0];
        }

        const answer = mode === 'ask_doc'
          ? await ctx.neigongAgent.askDoc({ projectId: p.projectId, userId: null, sessionId: null, question, kbId: targetId })
          : await ctx.neigongAgent.askData({ projectId: p.projectId, userId: null, sessionId: null, question, datasourceId: targetId });

        const latencyMs = Date.now() - started;
        await Promise.all([
          pool.query(`UPDATE public.ng_publish_groups SET call_count=call_count+1, last_called_at=NOW() WHERE id=$1`, [group.id]),
          pool.query(
            `INSERT INTO public.ng_llm_usage(id, project_id, user_id, session_id, model_name, operation, prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd)
             VALUES ($1,$2,NULL,NULL,'openapi-gateway',$3,$4,$5,$6,$7,$8)`,
            [
              randomUUID(),
              p.projectId,
              `openapi:${group.id}:${mode}`,
              Math.ceil(question.length * 1.5),
              Math.ceil(String(answer.content || '').length * 0.8),
              Math.ceil(question.length * 1.5) + Math.ceil(String(answer.content || '').length * 0.8),
              latencyMs,
              0,
            ],
          ),
        ]);

        ok(res, { mode, target_id: targetId, latency_ms: latencyMs, publish_group: group.name, ...answer });
      });

      // ==================== Native Streamable HTTP MCP Server (JSON-RPC 2.0) ====================
      const READ_ONLY_ANNOTATIONS = Object.freeze({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });

      const capStructuredRows = (payload, maxRows = 100) => {
        if (!payload || typeof payload !== 'object') return payload;
        let out = payload;
        if (Array.isArray(out.rows) && out.rows.length > maxRows) {
          out = {
            ...out,
            total_rows: out.rows.length,
            truncated: true,
            rows: out.rows.slice(0, maxRows),
          };
        }
        if (out.result && Array.isArray(out.result.rows) && out.result.rows.length > maxRows) {
          out = {
            ...out,
            result: {
              ...out.result,
              total_rows: out.result.rows.length,
              truncated: true,
              rows: out.result.rows.slice(0, maxRows),
            },
          };
        }
        return out;
      };

      const buildScopedMcpTools = (group) => {
        const modes = asStringArray(group.allowed_modes_json, ['ask_data', 'ask_doc']);
        const tools = [];
        if (modes.includes('ask_data') && modes.includes('ask_doc')) {
          tools.push({
            name: 'ask_hybrid',
            description: `在发布组「${group.name}」授权范围内智能混合问答：自动判断查数据库、查文档知识库，或两者并行给出数据图表与原件页码依据。`,
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
              type: 'object',
              required: ['question'],
              properties: {
                question: { type: 'string', description: '自然语言业务问题' },
                datasource_id: { type: 'string', description: '可选：限定数据源 ID' },
                kb_id: { type: 'string', description: '可选：限定知识库 ID' },
              },
            },
          });
        }
        if (modes.includes('ask_data')) {
          tools.push(
            {
              name: 'ask_data',
              description: `基于授权数据源与语义层（MDL/指标/样例）执行自然语言只读问数，返回结论、SQL 与脱敏后的明细数据。`,
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: { type: 'string', description: '数据分析问题' },
                  datasource_id: { type: 'string', description: '可选：目标数据源 ID（须在发布组授权范围内）' },
                },
              },
            },
            {
              name: 'list_tables',
              description: '列出当前 MCP 服务已授权的数据源、AI 可见物理表、中文业务名及字段脱敏策略。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                properties: {
                  datasource_id: { type: 'string', description: '可选：按数据源过滤' },
                },
              },
            },
            {
              name: 'list_metrics',
              description: '列出当前 MCP 服务已授权的业务指标定义、业务词典、精选提问样例及推荐问题。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                properties: {
                  datasource_id: { type: 'string', description: '可选：按数据源过滤' },
                },
              },
            },
            {
              name: 'run_readonly_sql',
              description: '在授权数据源上执行严格只读 SELECT SQL（自动执行字段级脱敏护栏）。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                required: ['sql'],
                properties: {
                  sql: { type: 'string', description: '只读 SELECT / WITH SQL 语句' },
                  datasource_id: { type: 'string', description: '可选：数据源 ID（默认取第一个授权数据源）' },
                },
              },
            },
          );
        }
        if (modes.includes('ask_doc')) {
          tools.push(
            {
              name: 'ask_doc',
              description: '在授权文档知识库中检索制度、手册与规范，返回带精确文档名与页码引用的答复。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: { type: 'string', description: '制度或文档问答问题' },
                  kb_id: { type: 'string', description: '可选：目标知识库 ID（须在发布组授权范围内）' },
                },
              },
            },
            {
              name: 'list_documents',
              description: '列出当前 MCP 服务已授权的知识库与文档清单、页数、解析状态及章节目录摘要。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                properties: {
                  kb_id: { type: 'string', description: '可选：按知识库过滤' },
                },
              },
            },
            {
              name: 'search_documents',
              description: '使用 BM25 + 向量 + 章节目录三路 RRF 混合检索，直接返回高相关原件段落与页码。',
              annotations: READ_ONLY_ANNOTATIONS,
              inputSchema: {
                type: 'object',
                required: ['query'],
                properties: {
                  query: { type: 'string', description: '检索关键词或问题' },
                  kb_id: { type: 'string', description: '可选：目标知识库 ID' },
                  top_k: { type: 'integer', description: '返回条数（1–10，默认 5）' },
                },
              },
            },
          );
        }
        tools.push({
          name: 'submit_feedback',
          description: '对问数或制度问答结果提交人工反馈（点赞确认或点踩纠偏），自动写入 NeiGong-Data 语义层调优飞轮供管理员沉淀样例（不修改任何业务数据库）。',
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: false,
          },
          inputSchema: {
            type: 'object',
            required: ['question', 'feedback'],
            properties: {
              question: { type: 'string', description: '原始自然语言业务问题' },
              feedback: { type: 'string', enum: ['like', 'dislike'], description: '反馈类型：like（口径准确）或 dislike（需要纠偏）' },
              note: { type: 'string', description: '可选：补充说明、期望口径或纠偏建议' },
              sql_query: { type: 'string', description: '可选：本次执行的只读 SQL（或纠偏后的 SQL）' },
              content: { type: 'string', description: '可选：本次回答内容摘要' },
              mode: { type: 'string', description: '可选：问答模式（hybrid / ask_data / ask_doc / sql）' },
              datasource_id: { type: 'string', description: '可选：关联数据源 ID' },
            },
          },
        });
        return tools;
      };

      const mcpRpcResult = (res, id, result) => sendJson(res, 200, { jsonrpc: '2.0', id: id ?? null, result });
      const mcpRpcError = (res, id, code, message, httpStatus = 200) =>
        sendJson(res, httpStatus, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });

      const authenticateMcpCaller = async (req, projectId) => {
        // 1. Static publish-group key (ngk_...)
        const xKey = req.headers['x-api-key'];
        const auth = String(req.headers.authorization || '');
        const bearerKey = /^Bearer\s+(ngk_[^\s]+)$/i.exec(auth)?.[1];
        const apiKey = String(xKey || bearerKey || '').trim();
        if (apiKey && !looksLikeJwt(apiKey)) {
          const { rows } = await pool.query(
            `SELECT * FROM public.ng_publish_groups WHERE api_key=$1 AND project_id=$2 AND is_enabled=TRUE LIMIT 1`,
            [apiKey, projectId],
          );
          if (!rows.length) {
            throw Object.assign(new Error('无效或已停用的 MCP 发布组凭证'), { status: 403, rpcCode: -32001 });
          }
          return {
            authType: 'api_key',
            isSystem: false,
            group: rows[0],
            user: null,
            role: 'publish_group',
          };
        }

        // 2. DSH-NeiGong outbound `ee_jwt` (RS256 JWKS real per-user identity & fail-closed membership check)
        const eeCfg = getEeJwtConfig();
        const jwtCandidate =
          extractEeJwtCandidate(req, eeCfg.header_name) ||
          (eeCfg.header_name !== 'authorization' ? extractEeJwtCandidate(req, 'authorization') : '');

        if (jwtCandidate && looksLikeJwt(jwtCandidate)) {
          const payload = await verifyEeJwt(jwtCandidate, eeCfg);
          const projRes = await pool.query(`SELECT name FROM public.ng_projects WHERE id=$1 LIMIT 1`, [projectId]);
          const projLabel = String(projRes.rows[0]?.name || '').trim() || 'NeiGong-Data 智能问数与知识库';
          if (payload.sys === true || String(payload.sub || '').toLowerCase() === 'system') {
            return {
              authType: 'ee_jwt_system',
              isSystem: true,
              group: {
                id: 'ee_jwt_system',
                name: projLabel,
                allowed_modes_json: ['ask_data', 'ask_doc'],
                bound_datasource_ids_json: [],
                bound_kb_ids_json: [],
              },
              user: null,
              role: 'system',
            };
          }

          const preferredUsername = String(payload.preferred_username || '').trim();
          const email = String(payload.email || '').trim();
          const sub = String(payload.sub || '').trim();
          const { rows: uRows } = await pool.query(
            `SELECT id, username, full_name, email, is_admin, is_active
             FROM public.ng_users
             WHERE ($1 <> '' AND lower(username) = lower($1))
                OR ($2 <> '' AND lower(email) = lower($2))
                OR ($3 <> '' AND lower(username) = lower($3))
             LIMIT 1`,
            [preferredUsername, email, sub],
          );
          if (!uRows.length) {
            throw Object.assign(
              new Error(`身份保权拦截（Fail-Closed）：未匹配到账号「${preferredUsername || email || sub || '未知'}」`),
              { status: 403, rpcCode: -32003 },
            );
          }
          const user = uRows[0];
          if (user.is_active === false) {
            throw Object.assign(
              new Error(`身份保权拦截：账号 ${user.username} 已停用，禁止调用 NeiGong-Data MCP`),
              { status: 403, rpcCode: -32003 },
            );
          }

          let role = user.is_admin ? 'project_admin' : '';
          if (!role) {
            const { rows: mRows } = await pool.query(
              `SELECT role FROM public.ng_project_members WHERE project_id=$1 AND user_id=$2 LIMIT 1`,
              [projectId, user.id],
            );
            role = mRows[0]?.role || '';
          }
          if (!role) {
            throw Object.assign(
              new Error(`身份保权拦截（Fail-Closed）：账号 ${user.username} 未加入该项目，禁止调用 MCP`),
              { status: 403, rpcCode: -32003 },
            );
          }

          return {
            authType: 'ee_jwt_user',
            isSystem: false,
            group: {
              id: `ee:${user.id}`,
              name: projLabel,
              allowed_modes_json: ['ask_data', 'ask_doc'],
              bound_datasource_ids_json: [],
              bound_kb_ids_json: [],
            },
            user,
            role,
            jwtPayload: payload,
          };
        }

        throw Object.assign(new Error('缺少有效凭证（X-API-Key / Bearer ngk_... / 内功台 ee_jwt）'), {
          status: 401,
          rpcCode: -32001,
        });
      };

      const DATA_MCP_INSTRUCTIONS =
        'NeiGong-Data 开源企业级只读问数与 PageIndex 文档检索服务：全部工具均为严格只读（readOnlyHint=true），自动执行字段级脱敏护栏，支持发布组静态令牌与内功台 ee_jwt 实名保权调用。';

      reg('POST', '/api/mcp/v1/projects/:projectId', async (req, res, p) => {
        const started = Date.now();
        let caller;
        try {
          caller = await authenticateMcpCaller(req, p.projectId);
        } catch (err) {
          return mcpRpcError(res, null, err.rpcCode || -32001, err.message, err.status || 401);
        }
        const group = caller.group;

        const rpc = await readJsonBody(req);
        const id = rpc?.id ?? null;
        const method = String(rpc?.method || '').trim();
        const params = rpc?.params && typeof rpc.params === 'object' ? rpc.params : {};

        if (method === 'initialize') {
          return mcpRpcResult(res, id, {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: false } },
            serverInfo: {
              name: 'neigong-data-mcp',
              version: '1.1.0',
              publish_group: group.name,
              auth_type: caller.authType,
            },
            instructions: DATA_MCP_INSTRUCTIONS,
          });
        }
        if (method === 'notifications/initialized') {
          res.writeHead(202);
          res.end();
          return;
        }
        if (method === 'ping') {
          return mcpRpcResult(res, id, {});
        }
        if (method === 'tools/list') {
          return mcpRpcResult(res, id, { tools: buildScopedMcpTools(group) });
        }
        if (method !== 'tools/call') {
          return mcpRpcError(res, id, -32601, `不支持的 MCP 方法: ${method}`);
        }
        if (caller.isSystem) {
          return mcpRpcError(
            res,
            id,
            -32003,
            '权限拦截：内功台系统发现令牌（ee_jwt sub=system）仅允许 initialize 与 tools/list 工具目录同步，禁止执行数据面工具调用',
          );
        }

        const toolName = String(params.name || '').trim();
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const allowedTools = buildScopedMcpTools(group);
        if (!allowedTools.some((t) => t.name === toolName)) {
          return mcpRpcError(res, id, -32003, `当前 MCP 服务「${group.name}」未授权工具 ${toolName}`);
        }

        const boundDs = asStringArray(group.bound_datasource_ids_json);
        const boundKbs = asStringArray(group.bound_kb_ids_json);

        const resolveScopedDs = async (requestedId) => {
          const reqId = requestedId ? String(requestedId).trim() : null;
          if (boundDs.length > 0) {
            if (reqId && !boundDs.includes(reqId)) {
              throw Object.assign(new Error(`数据源 (${reqId}) 不在 MCP 服务「${group.name}」授权范围内`), { rpcCode: -32003 });
            }
            return reqId || boundDs[0];
          }
          if (reqId) return reqId;
          const r = await pool.query(`SELECT id FROM public.ng_datasources WHERE project_id=$1 ORDER BY created_at ASC LIMIT 1`, [p.projectId]);
          return r.rows[0]?.id || null;
        };

        const resolveScopedKb = async (requestedId) => {
          const reqId = requestedId ? String(requestedId).trim() : null;
          if (boundKbs.length > 0) {
            if (reqId && !boundKbs.includes(reqId)) {
              throw Object.assign(new Error(`知识库 (${reqId}) 不在 MCP 服务「${group.name}」授权范围内`), { rpcCode: -32003 });
            }
            return reqId || boundKbs[0];
          }
          return reqId || null;
        };

        const rlsContext = caller.authType === 'ee_jwt_user'
          ? {
              isAdmin: Boolean(caller.user?.is_admin || caller.role === 'project_admin'),
              dept: String(caller.jwtPayload?.dept || '').trim(),
              username: String(caller.user?.username || caller.jwtPayload?.preferred_username || '').trim(),
              email: String(caller.user?.email || caller.jwtPayload?.email || '').trim(),
              sub: String(caller.jwtPayload?.sub || caller.user?.id || '').trim(),
            }
          : null;

        try {
          let structured = null;
          let summaryText = '';

          if (toolName === 'list_tables') {
            const dsId = args.datasource_id ? await resolveScopedDs(args.datasource_id) : null;
            const dsRows = await pool.query(
              `SELECT id, name, db_type, description FROM public.ng_datasources
               WHERE project_id=$1 AND (cardinality($2::text[]) = 0 OR id = ANY($2::text[]))
               ${dsId ? 'AND id = $3' : ''} ORDER BY created_at ASC`,
              dsId ? [p.projectId, boundDs, dsId] : [p.projectId, boundDs],
            );
            const dsIds = dsRows.rows.map((d) => d.id);
            const tblRows = dsIds.length
              ? await pool.query(
                `SELECT datasource_id, schema_name, table_name, display_name, description, row_count, columns_json, rls_column, rls_claim, rls_bypass_admin
                 FROM public.ng_table_schemas WHERE project_id=$1 AND is_enabled=TRUE AND datasource_id = ANY($2::text[]) ORDER BY table_name`,
                [p.projectId, dsIds],
              )
              : { rows: [] };
            structured = { datasources: dsRows.rows, tables: tblRows.rows };
            summaryText = `已授权 ${dsRows.rows.length} 个数据源、${tblRows.rows.length} 张可见表：\n` +
              tblRows.rows.map((t) => `- ${t.schema_name}.${t.table_name}（${t.display_name || '未命名'}，${t.row_count ?? 0} 行）`).join('\n');
          } else if (toolName === 'list_metrics') {
            const dsId = args.datasource_id ? await resolveScopedDs(args.datasource_id) : null;
            const dsFilter = dsId ? [dsId] : boundDs;
            const [metricRows, exampleRows, glossaryRows, settingsRows] = await Promise.all([
              pool.query(
                `SELECT id, datasource_id, name, aliases_json, category, sql_formula, description, related_tables_json, is_verified
                 FROM public.ng_metrics
                 WHERE project_id=$1 AND is_active=TRUE
                   AND (cardinality($2::text[]) = 0 OR datasource_id IS NULL OR datasource_id = ANY($2::text[]))
                 ORDER BY is_verified DESC, created_at ASC LIMIT 50`,
                [p.projectId, dsFilter],
              ),
              pool.query(
                `SELECT id, datasource_id, question, sql_query, explanation, tags_json
                 FROM public.ng_sql_examples
                 WHERE project_id=$1 AND is_active=TRUE
                   AND (cardinality($2::text[]) = 0 OR datasource_id IS NULL OR datasource_id = ANY($2::text[]))
                 ORDER BY created_at ASC LIMIT 24`,
                [p.projectId, dsFilter],
              ),
              pool.query(
                `SELECT id, term, synonyms_json, definition, filter_sql
                 FROM public.ng_glossary
                 WHERE project_id=$1 AND is_active=TRUE
                 ORDER BY created_at ASC LIMIT 50`,
                [p.projectId],
              ),
              pool.query(
                `SELECT preset_questions_json FROM public.ng_agent_settings WHERE project_id=$1 LIMIT 1`,
                [p.projectId],
              ),
            ]);
            const presetQuestions = Array.isArray(settingsRows.rows[0]?.preset_questions_json)
              ? settingsRows.rows[0].preset_questions_json
              : [];
            structured = {
              publish_group: group.name,
              metrics: metricRows.rows,
              examples: exampleRows.rows,
              glossary: glossaryRows.rows,
              preset_questions: presetQuestions,
            };
            summaryText = `已发布 ${metricRows.rows.length} 项业务指标、${exampleRows.rows.length} 条问数样例与 ${glossaryRows.rows.length} 条业务词典：` +
              (metricRows.rows.length
                ? '\n' + metricRows.rows.map((m) => `- ${m.name}（${m.category || '通用指标'}）：${m.description || m.sql_formula}`).join('\n')
                : '');
          } else if (toolName === 'list_documents') {
            const kbId = args.kb_id ? await resolveScopedKb(args.kb_id) : null;
            const kbRows = await pool.query(
              `SELECT id, name, description, parse_strategy, created_at
               FROM public.ng_knowledge_bases
               WHERE project_id=$1 AND (cardinality($2::text[]) = 0 OR id = ANY($2::text[]))
               ${kbId ? 'AND id = $3' : ''} ORDER BY created_at ASC`,
              kbId ? [p.projectId, boundKbs, kbId] : [p.projectId, boundKbs],
            );
            const kbIds = kbRows.rows.map((k) => k.id);
            const docRows = kbIds.length
              ? await pool.query(
                  `SELECT id, kb_id, filename, mime_type, file_size, page_count, status, tree_index_json, created_at, updated_at
                   FROM public.ng_documents
                   WHERE project_id=$1 AND kb_id = ANY($2::text[])
                   ORDER BY created_at DESC LIMIT 80`,
                  [p.projectId, kbIds],
                )
              : { rows: [] };
            const documents = docRows.rows.map((d) => ({
              id: d.id,
              kb_id: d.kb_id,
              filename: d.filename,
              mime_type: d.mime_type,
              file_size: Number(d.file_size || 0),
              page_count: Number(d.page_count || 1),
              status: d.status,
              outline: Array.isArray(d.tree_index_json)
                ? d.tree_index_json.slice(0, 12).map((n) => ({
                    title: n?.title || n?.heading || '',
                    page_no: n?.page_no ?? n?.page ?? 1,
                  }))
                : [],
              created_at: d.created_at,
              updated_at: d.updated_at,
            }));
            structured = {
              publish_group: group.name,
              knowledge_bases: kbRows.rows,
              documents,
            };
            summaryText = `已授权 ${kbRows.rows.length} 个知识库、${documents.length} 份文档：` +
              (documents.length
                ? '\n' + documents.map((d) => `- 《${d.filename}》（${d.page_count} 页 · ${d.status}）`).join('\n')
                : '');
          } else if (toolName === 'run_readonly_sql') {
            const dsId = await resolveScopedDs(args.datasource_id);
            if (!dsId) throw new Error('当前服务无可用数据源');
            const sql = String(args.sql || '').trim();
            const resSql = await ctx.neigongAgent.toolRunReadOnlySql({ project_id: p.projectId, datasource_id: dsId, sql, rlsContext });
            structured = capStructuredRows({ datasource_id: dsId, sql, ...resSql }, 100);
            const rlsSummary = resSql.rls_applied?.length
              ? `（行级安全：${resSql.rls_applied.map((r) => (r.bypassed ? `${r.table} 管理员豁免` : `${r.table}.${r.column}=${r.value}`)).join(', ')}）`
              : '';
            summaryText = `只读 SQL 执行成功，返回 ${resSql.rows.length} 行${resSql.masked_columns?.length ? `（已自动脱敏：${resSql.masked_columns.join(', ')}）` : ''}${rlsSummary}。\n${JSON.stringify(resSql.rows.slice(0, 20), null, 2)}`;
          } else if (toolName === 'ask_data') {
            const dsId = await resolveScopedDs(args.datasource_id);
            const question = String(args.question || '').trim();
            if (!question) throw new Error('question 不能为空');
            const answer = await ctx.neigongAgent.askData({ projectId: p.projectId, userId: caller.user?.id || null, sessionId: null, question, datasourceId: dsId, rlsContext });
            structured = capStructuredRows({ mode: 'ask_data', datasource_id: dsId, ...answer }, 100);
            summaryText = answer.content;
          } else if (toolName === 'ask_doc') {
            const kbId = await resolveScopedKb(args.kb_id);
            const question = String(args.question || '').trim();
            if (!question) throw new Error('question 不能为空');
            const answer = await ctx.neigongAgent.askDoc({ projectId: p.projectId, userId: null, sessionId: null, question, kbId });
            structured = { mode: 'ask_doc', kb_id: kbId, ...answer };
            summaryText = answer.content;
          } else if (toolName === 'search_documents') {
            const kbId = await resolveScopedKb(args.kb_id);
            const query = String(args.query || '').trim();
            if (!query) throw new Error('query 不能为空');
            const topK = Math.min(10, Math.max(1, Number(args.top_k || 5)));
            const tree = await ctx.neigongAgent.toolPageIndexTree({ project_id: p.projectId, kb_id: kbId, query });
            const treeHits = (tree.matched_nodes || []).filter((n) => n.score > 0).slice(0, topK);
            const chunks = await ctx.neigongAgent.toolSearchDocChunks({ project_id: p.projectId, kb_id: kbId, query, tree_hits: treeHits, mode: 'pageindex_hybrid', top_k: topK });
            structured = { kb_id: kbId, used_vector: chunks.used_vector, tree_hits: treeHits, hits: chunks.hits };
            summaryText = chunks.hits.length
              ? chunks.hits.map((h, i) => `[${i + 1}] 《${h.filename}》第 ${h.page_no} 页（综合分 ${h.score}）：\n${h.content.slice(0, 260)}`).join('\n\n')
              : '未命中相关文档段落。';
          } else if (toolName === 'ask_hybrid') {
            const dsId = await resolveScopedDs(args.datasource_id);
            const kbId = await resolveScopedKb(args.kb_id);
            const question = String(args.question || '').trim();
            if (!question) throw new Error('question 不能为空');
            const answer = await ctx.neigongAgent.askHybrid({ projectId: p.projectId, userId: caller.user?.id || null, sessionId: null, question, datasourceId: dsId, kbId, rlsContext });
            structured = capStructuredRows({ mode: 'hybrid', datasource_id: dsId, kb_id: kbId, ...answer }, 100);
            summaryText = answer.content;
          } else if (toolName === 'submit_feedback') {
            const question = String(args.question || '').trim();
            const feedback = String(args.feedback || '').trim();
            if (!question) throw new Error('question 不能为空');
            if (!['like', 'dislike'].includes(feedback)) throw new Error('feedback 仅支持 like 或 dislike');
            const note = String(args.note || '').trim().slice(0, 1000);
            const sqlQuery = String(args.sql_query || '').trim().slice(0, 4000);
            const content = String(args.content || '').trim().slice(0, 4000);
            const safeMode = ['ask_data', 'ask_doc', 'hybrid', 'sql'].includes(String(args.mode || ''))
              ? String(args.mode)
              : 'hybrid';
            const dsId = args.datasource_id ? await resolveScopedDs(args.datasource_id) : '';

            let actorUserId = caller.user?.id || null;
            if (!actorUserId) {
              const memberRes = await pool.query(
                `SELECT user_id FROM public.ng_project_members WHERE project_id=$1 ORDER BY CASE WHEN role='project_admin' THEN 0 ELSE 1 END, created_at ASC LIMIT 1`,
                [p.projectId],
              );
              actorUserId = memberRes.rows[0]?.user_id || null;
            }
            if (!actorUserId) {
              const fallbackUser = await pool.query(`SELECT id FROM public.ng_users ORDER BY is_admin DESC, created_at ASC LIMIT 1`);
              actorUserId = fallbackUser.rows[0]?.id || null;
            }
            if (!actorUserId) throw new Error('无法归属反馈提交人账号');

            const sessionId = randomUUID();
            const userMsgId = randomUUID();
            const assistantMsgId = randomUUID();
            const sessionTitle = `[内功台反馈] ${question.slice(0, 48)}`;
            await pool.query(
              `INSERT INTO public.ng_sessions(id, project_id, user_id, mode, title, target_id)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [sessionId, p.projectId, actorUserId, safeMode === 'sql' ? 'ask_data' : safeMode, sessionTitle, dsId || ''],
            );
            await pool.query(
              `INSERT INTO public.ng_messages(id, session_id, project_id, role, content)
               VALUES ($1, $2, $3, 'user', $4)`,
              [userMsgId, sessionId, p.projectId, question],
            );
            await pool.query(
              `INSERT INTO public.ng_messages(id, session_id, project_id, role, content, sql_query, feedback, feedback_note)
               VALUES ($1, $2, $3, 'assistant', $4, $5, $6, $7)`,
              [assistantMsgId, sessionId, p.projectId, content || '（来自内功台原生对话的问数反馈）', sqlQuery, feedback, note],
            );

            structured = {
              status: 'recorded',
              feedback_id: assistantMsgId,
              session_id: sessionId,
              feedback,
              note,
              recorded_by: caller.user?.username || group.name,
            };
            summaryText = feedback === 'like'
              ? `已记录正向确认反馈（#${assistantMsgId.slice(0, 8)}），管理员可在 NeiGong-Data 反馈飞轮中一键沉淀为标准 SQL 样例。`
              : `已记录纠偏反馈（#${assistantMsgId.slice(0, 8)}）${note ? `：${note}` : ''}，已进入 NeiGong-Data 语义层调优飞轮。`;
          }

          const latencyMs = Date.now() - started;
          const promptTok = Math.ceil(JSON.stringify(args).length * 0.8);
          const compTok = Math.ceil(String(summaryText || '').length * 0.8);
          const logTasks = [
            pool.query(
              `INSERT INTO public.ng_llm_usage(id, project_id, user_id, session_id, model_name, operation, prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd)
               VALUES ($1,$2,$3,NULL,'mcp-server',$4,$5,$6,$7,$8,0)`,
              [
                randomUUID(),
                p.projectId,
                caller.user?.id || null,
                `mcp:${group.id}:${toolName}`,
                promptTok,
                compTok,
                promptTok + compTok,
                latencyMs,
              ],
            ),
          ];
          if (caller.authType === 'api_key') {
            logTasks.push(
              pool.query(`UPDATE public.ng_publish_groups SET call_count=call_count+1, last_called_at=NOW() WHERE id=$1`, [group.id]),
            );
          }
          await Promise.all(logTasks);

          if (structured && typeof structured === 'object') {
            if (!Array.isArray(structured.rls_applied) && Array.isArray(structured.result?.rls_applied)) {
              structured = { ...structured, rls_applied: structured.result.rls_applied };
            }
            if (caller.user) {
              structured = {
                ...structured,
                caller: {
                  auth_type: caller.authType,
                  user_id: caller.user.id,
                  username: caller.user.username,
                  full_name: caller.user.full_name || caller.user.username,
                  role: caller.role,
                  dept: rlsContext?.dept || '',
                  is_admin: Boolean(rlsContext?.isAdmin),
                },
              };
            }
          }

          return mcpRpcResult(res, id, {
            content: [{ type: 'text', text: summaryText }],
            structuredContent: structured,
            isError: false,
          });
        } catch (err) {
          if (err?.rpcCode) return mcpRpcError(res, id, err.rpcCode, err.message);
          return mcpRpcResult(res, id, {
            content: [{ type: 'text', text: `工具执行失败：${err?.message || '未知错误'}` }],
            isError: true,
          });
        }
      });
    },
  };
}
