import { randomUUID } from 'node:crypto';
import { ok, fail, readJsonBody } from '../core/http.js';
import { ROLES, hashPassword, normalizeRoleCode, roleDefinition, verifyPassword } from '../core/auth.js';
import { encryptSecret, decryptSecret } from '../core/crypto.js';

export function createAuthAdminApiPlugin({ pool }) {
  return {
    name: 'neigong-data-api-auth-admin',
    inject: ['httpRoutes', 'identity'],
    apply(ctx) {
      const reg = (m, p, h) => ctx.effect(() => ctx.httpRoutes.register(m, p, h), `api.authAdmin.${m}.${p}`);
      const requireAdmin = async (req) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        if (!principal.user.isAdmin) throw Object.assign(new Error('需要系统管理员权限'), { status: 403 });
        return principal;
      };

      // ---- Auth ----
      reg('POST', '/api/auth/login', async (req, res) => {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (!username || !password) return fail(res, 422, '请输入用户名和密码');
        const { rows } = await pool.query(`SELECT * FROM public.ng_users WHERE username = $1 LIMIT 1`, [username]);
        const user = rows[0];
        if (!user || !verifyPassword(user.password_hash, password)) {
          return fail(res, 401, '用户名或密码错误');
        }
        if (!user.is_active) return fail(res, 403, '该账号已被停用');
        await pool.query(`UPDATE public.ng_users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [user.id]);
        const token = ctx.identity.issueToken(user);
        ok(res, {
          access_token: token,
          token_type: 'bearer',
          user: {
            id: user.id,
            username: user.username,
            full_name: user.full_name,
            email: user.email,
            is_admin: Boolean(user.is_admin),
            can_create_project: Boolean(user.can_create_project || user.is_admin),
          },
        }, '登录成功');
      });

      reg('GET', '/api/auth/me', async (req, res) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        ok(res, principal.user);
      });

      reg('PUT', '/api/auth/profile', async (req, res) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        const body = await readJsonBody(req);
        const fullName = body.full_name != null ? String(body.full_name).trim().slice(0, 120) : principal.user.full_name;
        const email = body.email != null ? String(body.email).trim().slice(0, 160) : principal.user.email;
        const { rows } = await pool.query(
          `UPDATE public.ng_users SET full_name=$2, email=$3, updated_at=NOW() WHERE id=$1
           RETURNING id, username, full_name, email, is_admin, can_create_project, is_active`,
          [principal.userId, fullName, email],
        );
        ok(res, rows[0], '个人资料已更新');
      });

      reg('POST', '/api/auth/change-password', async (req, res) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        const body = await readJsonBody(req);
        const oldPwd = String(body.old_password || '');
        const newPwd = String(body.new_password || '');
        if (newPwd.length < 6) return fail(res, 422, '新密码长度至少 6 位');
        const { rows } = await pool.query(`SELECT password_hash FROM public.ng_users WHERE id=$1`, [principal.userId]);
        if (!rows[0] || !verifyPassword(rows[0].password_hash, oldPwd)) {
          return fail(res, 400, '当前密码不正确');
        }
        await pool.query(`UPDATE public.ng_users SET password_hash=$2, updated_at=NOW() WHERE id=$1`, [principal.userId, hashPassword(newPwd)]);
        ok(res, null, '密码已修改');
      });

      // ---- Built-in 3 Roles ----
      reg('GET', '/api/roles', async (req, res) => {
        await ctx.identity.authenticateRequest(req.headers);
        ok(res, ROLES);
      });

      // ---- Projects ----
      reg('GET', '/api/projects', async (req, res) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        let rows;
        if (principal.user.isAdmin) {
          ({ rows } = await pool.query(`
            SELECT p.*,
              (SELECT count(*)::int FROM public.ng_project_members m WHERE m.project_id = p.id) AS member_count,
              (SELECT count(*)::int FROM public.ng_datasources d WHERE d.project_id = p.id) AS datasource_count,
              (SELECT count(*)::int FROM public.ng_knowledge_bases k WHERE k.project_id = p.id) AS kb_count
            FROM public.ng_projects p ORDER BY p.created_at ASC
          `));
          rows = rows.map((r) => ({ ...r, my_role: 'project_admin', my_permissions: roleDefinition('project_admin').permissions }));
        } else {
          ({ rows } = await pool.query(`
            SELECT p.*, m.role AS my_role,
              (SELECT count(*)::int FROM public.ng_project_members m2 WHERE m2.project_id = p.id) AS member_count,
              (SELECT count(*)::int FROM public.ng_datasources d WHERE d.project_id = p.id) AS datasource_count,
              (SELECT count(*)::int FROM public.ng_knowledge_bases k WHERE k.project_id = p.id) AS kb_count
            FROM public.ng_projects p
            JOIN public.ng_project_members m ON m.project_id = p.id AND m.user_id = $1
            ORDER BY p.created_at ASC
          `, [principal.userId]));
          rows = rows.map((r) => ({ ...r, my_role: normalizeRoleCode(r.my_role), my_permissions: roleDefinition(r.my_role).permissions }));
        }
        ok(res, rows);
      });

      reg('POST', '/api/projects', async (req, res) => {
        const principal = await ctx.identity.authenticateRequest(req.headers);
        if (!principal.user.isAdmin && !principal.user.can_create_project) {
          return fail(res, 403, '当前账号没有创建项目权限');
        }
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name || name.length > 120) return fail(res, 422, '请输入有效的项目名称');
        const id = randomUUID();
        const { rows } = await pool.query(
          `INSERT INTO public.ng_projects(id, name, description, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
          [id, name, String(body.description || '').trim(), principal.userId],
        );
        await pool.query(
          `INSERT INTO public.ng_project_members(id, project_id, user_id, role) VALUES ($1,$2,$3,'project_admin') ON CONFLICT DO NOTHING`,
          [randomUUID(), id, principal.userId],
        );
        await pool.query(
          `INSERT INTO public.ng_agent_settings(project_id) VALUES ($1) ON CONFLICT DO NOTHING`,
          [id],
        );
        ok(res, { ...rows[0], my_role: 'project_admin', my_permissions: roleDefinition('project_admin').permissions }, '项目创建成功');
      });

      reg('PUT', '/api/projects/:projectId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['member_manage'] });
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name) return fail(res, 422, '项目名称不能为空');
        const { rows } = await pool.query(
          `UPDATE public.ng_projects SET name=$2, description=$3, updated_at=NOW() WHERE id=$1 RETURNING *`,
          [p.projectId, name, String(body.description || '').trim()],
        );
        ok(res, rows[0], '项目信息已更新');
      });

      reg('DELETE', '/api/projects/:projectId', async (req, res, p) => {
        await requireAdmin(req);
        await pool.query(`DELETE FROM public.ng_projects WHERE id=$1`, [p.projectId]);
        ok(res, null, '项目已删除');
      });

      // ---- Project Members ----
      reg('GET', '/api/projects/:projectId/members', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`
          SELECT m.id, m.project_id, m.user_id, m.role, m.created_at,
                 u.username, u.full_name, u.email, u.is_admin, u.is_active
          FROM public.ng_project_members m
          JOIN public.ng_users u ON u.id = m.user_id
          WHERE m.project_id = $1
          ORDER BY CASE m.role WHEN 'project_admin' THEN 1 WHEN 'maintainer' THEN 2 ELSE 3 END, m.created_at ASC
        `, [p.projectId]);
        ok(res, rows.map((r) => ({ ...r, role: normalizeRoleCode(r.role), role_name: roleDefinition(r.role).name })));
      });

      reg('GET', '/api/projects/:projectId/member-candidates', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['member_manage'] });
        const kw = (url.searchParams.get('keyword') || '').trim();
        const params = [p.projectId];
        let searchClause = '';
        if (kw) {
          params.push(`%${kw}%`);
          searchClause = `AND (u.username ILIKE $2 OR COALESCE(u.full_name,'') ILIKE $2 OR COALESCE(u.email,'') ILIKE $2)`;
        }
        const { rows } = await pool.query(`
          SELECT u.id, u.username, u.full_name, u.email, u.is_admin,
                 EXISTS(SELECT 1 FROM public.ng_project_members m WHERE m.project_id=$1 AND m.user_id=u.id) AS is_joined
          FROM public.ng_users u
          WHERE u.is_active = TRUE ${searchClause}
          ORDER BY is_joined ASC, u.username ASC LIMIT 50
        `, params);
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/members', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['member_manage'] });
        const body = await readJsonBody(req);
        const userId = String(body.user_id || '').trim();
        const role = normalizeRoleCode(body.role || 'viewer');
        if (!userId) return fail(res, 422, '请选择目标用户');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_project_members(id, project_id, user_id, role)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (project_id, user_id) DO UPDATE SET role=EXCLUDED.role, updated_at=NOW()
           RETURNING *`,
          [randomUUID(), p.projectId, userId, role],
        );
        ok(res, rows[0], '已加入项目');
      });

      reg('PUT', '/api/projects/:projectId/members/:userId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['member_manage'] });
        const body = await readJsonBody(req);
        const role = normalizeRoleCode(body.role);
        const { rows } = await pool.query(
          `UPDATE public.ng_project_members SET role=$3, updated_at=NOW()
           WHERE project_id=$1 AND user_id=$2 RETURNING *`,
          [p.projectId, p.userId, role],
        );
        if (!rows.length) return fail(res, 404, '成员不存在');
        ok(res, rows[0], '角色已更新');
      });

      reg('DELETE', '/api/projects/:projectId/members/:userId', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['member_manage'] });
        if (principal.userId === p.userId) return fail(res, 400, '不能移除自己');
        await pool.query(`DELETE FROM public.ng_project_members WHERE project_id=$1 AND user_id=$2`, [p.projectId, p.userId]);
        ok(res, null, '已移出项目');
      });

      // ---- System Admin: Users ----
      reg('GET', '/api/admin/users', async (req, res, _p, url) => {
        await requireAdmin(req);
        const kw = (url.searchParams.get('keyword') || '').trim();
        const params = [];
        let where = '';
        if (kw) {
          params.push(`%${kw}%`);
          where = `WHERE username ILIKE $1 OR COALESCE(full_name,'') ILIKE $1 OR COALESCE(email,'') ILIKE $1`;
        }
        const { rows } = await pool.query(
          `SELECT id, username, full_name, email, is_admin, can_create_project, is_active, last_login_at, created_at
           FROM public.ng_users ${where} ORDER BY created_at DESC LIMIT 200`,
          params,
        );
        ok(res, rows);
      });

      reg('POST', '/api/admin/users', async (req, res) => {
        await requireAdmin(req);
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (!/^[A-Za-z0-9_.-]{3,50}$/.test(username)) {
          return fail(res, 422, '用户名需为 3~50 位字母、数字、下划线或点号');
        }
        if (password.length < 6) return fail(res, 422, '初始密码长度至少 6 位');
        const id = randomUUID();
        const isAdmin = Boolean(body.is_admin);
        const canCreate = isAdmin || Boolean(body.can_create_project);
        let created;
        try {
          const { rows } = await pool.query(
            `INSERT INTO public.ng_users(id, username, full_name, email, password_hash, is_admin, can_create_project, is_active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)
             RETURNING id, username, full_name, email, is_admin, can_create_project, is_active, created_at`,
            [id, username, String(body.full_name || '').trim() || null, String(body.email || '').trim() || null, hashPassword(password), isAdmin, canCreate],
          );
          created = rows[0];
        } catch (err) {
          if (err.code === '23505') return fail(res, 409, '用户名已存在');
          throw err;
        }
        let membership = null;
        if (body.project_id) {
          const role = normalizeRoleCode(body.role || 'maintainer');
          const { rows } = await pool.query(
            `INSERT INTO public.ng_project_members(id, project_id, user_id, role)
             VALUES ($1,$2,$3,$4) ON CONFLICT (project_id, user_id) DO UPDATE SET role=EXCLUDED.role RETURNING *`,
            [randomUUID(), body.project_id, id, role],
          );
          membership = rows[0];
        }
        ok(res, { ...created, ...(membership ? { membership } : {}) }, '用户创建成功');
      });

      reg('PUT', '/api/admin/users/:userId', async (req, res, p) => {
        const principal = await requireAdmin(req);
        const body = await readJsonBody(req);
        const sets = [];
        const vals = [p.userId];
        if (body.full_name !== undefined) { vals.push(String(body.full_name || '').trim() || null); sets.push(`full_name=$${vals.length}`); }
        if (body.email !== undefined) { vals.push(String(body.email || '').trim() || null); sets.push(`email=$${vals.length}`); }
        if (typeof body.is_admin === 'boolean') {
          if (p.userId === principal.userId && !body.is_admin) return fail(res, 400, '不能取消自己的管理员身份');
          vals.push(body.is_admin); sets.push(`is_admin=$${vals.length}`);
        }
        if (typeof body.can_create_project === 'boolean') { vals.push(body.can_create_project); sets.push(`can_create_project=$${vals.length}`); }
        if (typeof body.is_active === 'boolean') {
          if (p.userId === principal.userId && !body.is_active) return fail(res, 400, '不能停用当前登录账号');
          vals.push(body.is_active); sets.push(`is_active=$${vals.length}`);
        }
        if (body.password && String(body.password).length >= 6) {
          vals.push(hashPassword(String(body.password))); sets.push(`password_hash=$${vals.length}`);
        }
        if (!sets.length) return fail(res, 422, '无有效修改项');
        sets.push('updated_at=NOW()');
        const { rows } = await pool.query(
          `UPDATE public.ng_users SET ${sets.join(', ')} WHERE id=$1
           RETURNING id, username, full_name, email, is_admin, can_create_project, is_active, created_at`,
          vals,
        );
        if (!rows.length) return fail(res, 404, '用户不存在');
        ok(res, rows[0], '用户信息已更新');
      });

      reg('DELETE', '/api/admin/users/:userId', async (req, res, p) => {
        const principal = await requireAdmin(req);
        if (principal.userId === p.userId) return fail(res, 400, '不能删除自己');
        await pool.query(`DELETE FROM public.ng_users WHERE id=$1`, [p.userId]);
        ok(res, null, '用户已删除');
      });

      // ---- System Admin: Global & Project Models ----
      reg('GET', '/api/models', async (req, res, _p, url) => {
        await ctx.identity.authenticateRequest(req.headers);
        const projectId = url.searchParams.get('project_id');
        const { rows } = projectId
          ? await pool.query(`SELECT id, project_id, name, provider, category, model_name, api_base, CASE WHEN api_key <> '' THEN '••••••••' ELSE '' END AS api_key_masked, dimension, is_default, is_enabled, created_at FROM public.ng_models WHERE project_id IS NULL OR project_id=$1 ORDER BY is_default DESC, created_at DESC`, [projectId])
          : await pool.query(`SELECT id, project_id, name, provider, category, model_name, api_base, CASE WHEN api_key <> '' THEN '••••••••' ELSE '' END AS api_key_masked, dimension, is_default, is_enabled, created_at FROM public.ng_models ORDER BY is_default DESC, created_at DESC`);
        ok(res, rows);
      });

      reg('POST', '/api/admin/models/test', async (req, res) => {
        await requireAdmin(req);
        const b = await readJsonBody(req);
        const started = Date.now();
        let target = {
          provider: b.provider || 'openai-compatible',
          category: b.category || 'llm',
          model_name: b.model_name || '',
          api_base: b.api_base || '',
          api_key: b.api_key || '',
        };
        if (b.model_id) {
          const { rows } = await pool.query(`SELECT * FROM public.ng_models WHERE id=$1`, [b.model_id]);
          if (!rows.length) return fail(res, 404, '模型不存在');
          target = { ...rows[0], api_key: decryptSecret(rows[0].api_key || '') };
        }
        if (target.provider === 'local-dsh' || String(target.api_base || '').startsWith('local://')) {
          return ok(res, { ok: true, latency_ms: Date.now() - started, model_name: target.model_name, reply_preview: 'DSH 内置本地语义规划引擎就绪（无需远端 API Key）' }, '连通性验证通过');
        }
        const base = String(target.api_base || '').replace(/\/+$/, '');
        if (!base) return fail(res, 422, '请填写 API Base URL');
        const headers = { 'content-type': 'application/json' };
        if (target.api_key) headers.authorization = `Bearer ${target.api_key}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        try {
          if (target.category === 'embedding') {
            const ep = base.endsWith('/embeddings') ? base : `${base}/embeddings`;
            const resp = await fetch(ep, {
              method: 'POST',
              headers,
              body: JSON.stringify({ model: target.model_name, input: 'NeiGong-Data health check' }),
              signal: controller.signal,
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 140)}`);
            const json = await resp.json();
            const dim = json?.data?.[0]?.embedding?.length || 0;
            return ok(res, { ok: true, latency_ms: Date.now() - started, model_name: target.model_name, reply_preview: `向量维度 ${dim}` }, 'Embedding 模型连通性通过');
          }
          const ep = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
          const resp = await fetch(ep, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: target.model_name,
              messages: [{ role: 'user', content: 'Reply with OK' }],
              max_tokens: 12,
              temperature: 0,
            }),
            signal: controller.signal,
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 140)}`);
          const json = await resp.json();
          const reply = json?.choices?.[0]?.message?.content?.trim() || 'OK';
          return ok(res, { ok: true, latency_ms: Date.now() - started, model_name: target.model_name, reply_preview: reply.slice(0, 60) }, 'LLM 模型连通性通过');
        } catch (err) {
          return fail(res, 502, `模型连通失败：${err?.name === 'AbortError' ? '连接超时 (12s)' : err.message}`);
        } finally {
          clearTimeout(timer);
        }
      });

      reg('POST', '/api/admin/models', async (req, res) => {
        await requireAdmin(req);
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const modelName = String(body.model_name || '').trim();
        if (!name || !modelName) return fail(res, 422, '请填写模型显示名称与模型标识');
        const id = randomUUID();
        const cat = body.category === 'embedding' ? 'embedding' : 'llm';
        if (body.is_default) {
          await pool.query(`UPDATE public.ng_models SET is_default=FALSE WHERE category=$1 AND project_id IS NULL`, [cat]);
        }
        const { rows } = await pool.query(
          `INSERT INTO public.ng_models(id, project_id, name, provider, category, model_name, api_base, api_key, dimension, is_default, is_enabled)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE) RETURNING id, project_id, name, provider, category, model_name, api_base, dimension, is_default, is_enabled, created_at`,
          [id, body.project_id || null, name, String(body.provider || 'openai-compatible'), cat, modelName, String(body.api_base || 'https://api.openai.com/v1'), encryptSecret(String(body.api_key || '')), body.dimension ? Number(body.dimension) : null, Boolean(body.is_default)],
        );
        ok(res, rows[0], '模型配置已创建');
      });

      reg('PUT', '/api/admin/models/:modelId', async (req, res, p) => {
        await requireAdmin(req);
        const body = await readJsonBody(req);
        const sets = [];
        const vals = [p.modelId];
        for (const k of ['name', 'provider', 'category', 'model_name', 'api_base']) {
          if (body[k] !== undefined) { vals.push(String(body[k])); sets.push(`${k}=$${vals.length}`); }
        }
        if (body.api_key !== undefined && body.api_key !== '••••••••') { vals.push(encryptSecret(String(body.api_key))); sets.push(`api_key=$${vals.length}`); }
        if (typeof body.is_default === 'boolean') { vals.push(body.is_default); sets.push(`is_default=$${vals.length}`); }
        if (typeof body.is_enabled === 'boolean') { vals.push(body.is_enabled); sets.push(`is_enabled=$${vals.length}`); }
        if (body.dimension !== undefined) { vals.push(body.dimension ? Number(body.dimension) : null); sets.push(`dimension=$${vals.length}`); }
        sets.push('updated_at=NOW()');
        const { rows } = await pool.query(
          `UPDATE public.ng_models SET ${sets.join(', ')} WHERE id=$1 RETURNING id, project_id, name, provider, category, model_name, api_base, dimension, is_default, is_enabled`,
          vals,
        );
        ok(res, rows[0], '模型配置已更新');
      });

      reg('DELETE', '/api/admin/models/:modelId', async (req, res, p) => {
        await requireAdmin(req);
        await pool.query(`DELETE FROM public.ng_models WHERE id=$1`, [p.modelId]);
        ok(res, null, '模型配置已删除');
      });

      // ---- System Admin: Session Browser & Context Insights (LLM Cost) ----
      reg('GET', '/api/admin/sessions', async (req, res, _p, url) => {
        await requireAdmin(req);
        const kw = (url.searchParams.get('keyword') || '').trim();
        const projectId = (url.searchParams.get('project_id') || '').trim();
        const mode = (url.searchParams.get('mode') || '').trim();
        const params = [];
        const conds = [];
        if (kw) {
          params.push(`%${kw}%`);
          conds.push(`(s.title ILIKE $${params.length} OR u.username ILIKE $${params.length} OR p.name ILIKE $${params.length})`);
        }
        if (projectId) {
          params.push(projectId);
          conds.push(`s.project_id = $${params.length}`);
        }
        if (mode === 'ask_data' || mode === 'ask_doc') {
          params.push(mode);
          conds.push(`s.mode = $${params.length}`);
        }
        const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const { rows } = await pool.query(`
          SELECT s.id, s.project_id, p.name AS project_name, s.user_id, u.username, s.mode, s.title, s.created_at, s.updated_at,
                 (SELECT count(*)::int FROM public.ng_messages m WHERE m.session_id = s.id) AS message_count
          FROM public.ng_sessions s
          JOIN public.ng_projects p ON p.id = s.project_id
          JOIN public.ng_users u ON u.id = s.user_id
          ${where}
          ORDER BY s.updated_at DESC LIMIT 100
        `, params);
        ok(res, rows);
      });

      reg('GET', '/api/admin/sessions/:sessionId/messages', async (req, res, p) => {
        await requireAdmin(req);
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_messages WHERE session_id=$1 ORDER BY created_at ASC`,
          [p.sessionId],
        );
        ok(res, rows);
      });

      reg('GET', '/api/admin/llm-usage', async (req, res, _p, url) => {
        await requireAdmin(req);
        const daysParam = (url?.searchParams?.get('days') || 'all').trim();
        const daysNum = Number(daysParam);
        const useFilter = Number.isFinite(daysNum) && daysNum > 0;
        const timeWhere = useFilter ? `WHERE created_at >= NOW() - ($1::int * INTERVAL '1 day')` : '';
        const timeWhereU = useFilter ? `WHERE u.created_at >= NOW() - ($1::int * INTERVAL '1 day')` : '';
        const params = useFilter ? [daysNum] : [];

        const [summaryRes, dailyRes, byProjectRes, byModelRes, recentRes] = await Promise.all([
          pool.query(`
            SELECT count(*)::int AS total_calls,
                   COALESCE(SUM(prompt_tokens),0)::bigint AS prompt_tokens,
                   COALESCE(SUM(completion_tokens),0)::bigint AS completion_tokens,
                   COALESCE(SUM(total_tokens),0)::bigint AS total_tokens,
                   COALESCE(ROUND(AVG(latency_ms))::int, 0) AS avg_latency_ms,
                   COALESCE(SUM(cost_usd),0)::double precision AS total_cost_usd
            FROM public.ng_llm_usage
            ${timeWhere}
          `, params),
          pool.query(`
            SELECT TO_CHAR(DATE(created_at), 'YYYY-MM-DD') AS day,
                   count(*)::int AS calls,
                   COALESCE(SUM(total_tokens),0)::bigint AS total_tokens,
                   COALESCE(SUM(cost_usd),0)::double precision AS cost_usd
            FROM public.ng_llm_usage
            ${timeWhere}
            GROUP BY DATE(created_at)
            ORDER BY DATE(created_at) ASC
          `, params),
          pool.query(`
            SELECT COALESCE(p.name, '系统/未归属') AS project_name,
                   count(*)::int AS calls,
                   COALESCE(SUM(u.total_tokens),0)::bigint AS total_tokens,
                   COALESCE(SUM(u.cost_usd),0)::double precision AS cost_usd
            FROM public.ng_llm_usage u
            LEFT JOIN public.ng_projects p ON p.id = u.project_id
            ${timeWhereU}
            GROUP BY COALESCE(p.name, '系统/未归属')
            ORDER BY total_tokens DESC
          `, params),
          pool.query(`
            SELECT model_name, operation,
                   count(*)::int AS calls,
                   COALESCE(SUM(total_tokens),0)::bigint AS total_tokens,
                   COALESCE(ROUND(AVG(latency_ms))::int, 0) AS avg_latency_ms,
                   COALESCE(SUM(cost_usd),0)::double precision AS cost_usd
            FROM public.ng_llm_usage
            ${timeWhere}
            GROUP BY model_name, operation
            ORDER BY total_tokens DESC
          `, params),
          pool.query(`
            SELECT u.id, u.model_name, u.operation, u.prompt_tokens, u.completion_tokens, u.total_tokens, u.latency_ms, u.cost_usd, u.created_at,
                   p.name AS project_name, usr.username
            FROM public.ng_llm_usage u
            LEFT JOIN public.ng_projects p ON p.id = u.project_id
            LEFT JOIN public.ng_users usr ON usr.id = u.user_id
            ${timeWhereU}
            ORDER BY u.created_at DESC LIMIT 50
          `, params),
        ]);
        ok(res, {
          days: useFilter ? daysNum : 'all',
          summary: summaryRes.rows[0],
          daily_trend: dailyRes.rows,
          by_project: byProjectRes.rows,
          by_model: byModelRes.rows,
          recent: recentRes.rows,
        });
      });
    },
  };
}
