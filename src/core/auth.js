import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Service } from '@deepseek-ai/cordis';

export const ROLES = Object.freeze([
  {
    code: 'project_admin',
    name: '项目管理员',
    description: '拥有当前项目全部管理权限（成员、数据源、语义层、知识库、发布组与模型）',
    permissions: [
      'ask_data',
      'data_manage',
      'business_config',
      'report_manage',
      'member_manage',
      'model_service_manage',
      'approve_config',
    ],
  },
  {
    code: 'maintainer',
    name: '项目维护者',
    description: '维护数据源、文档知识库、指标/词典/样例/评测及日常问数问答',
    permissions: ['ask_data', 'data_manage', 'business_config', 'report_manage', 'approve_config'],
  },
  {
    code: 'viewer',
    name: '只读成员',
    description: '仅使用智能问数、文档问答与只读查看',
    permissions: ['ask_data'],
  },
]);

const ROLE_ALIASES = Object.freeze({
  developer: 'maintainer',
  owner: 'project_admin',
  admin: 'project_admin',
});

export function normalizeRoleCode(code) {
  const raw = String(code || '').trim().toLowerCase();
  const mapped = ROLE_ALIASES[raw] || raw;
  return ROLES.some((r) => r.code === mapped) ? mapped : 'viewer';
}

export function roleDefinition(code) {
  const norm = normalizeRoleCode(code);
  return ROLES.find((r) => r.code === norm) || ROLES[2];
}

export function hashPassword(plain) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(String(plain), salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(stored, plain) {
  if (typeof stored !== 'string' || typeof plain !== 'string') return false;
  if (!stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const derived = scryptSync(plain, parts[1], 32);
  const expected = Buffer.from(parts[2], 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

export function signJwt(payload, secret, ttlSeconds = 7 * 24 * 3600) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token, secret) {
  if (typeof token !== 'string') throw Object.assign(new Error('缺少认证令牌'), { status: 401 });
  const parts = token.split('.');
  if (parts.length !== 3) throw Object.assign(new Error('认证令牌格式无效'), { status: 401 });
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const left = Buffer.from(sig, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw Object.assign(new Error('认证令牌签名无效'), { status: 401 });
  }
  const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
    throw Object.assign(new Error('认证令牌已过期'), { status: 401 });
  }
  return decoded;
}

export function extractBearer(headers) {
  const auth = typeof headers?.get === 'function'
    ? headers.get('authorization')
    : (headers?.authorization || headers?.Authorization || '');
  const m = /^Bearer\s+([^\s]+)$/i.exec(String(auth || '').trim());
  if (!m) throw Object.assign(new Error('未提供认证令牌'), { status: 401 });
  return m[1];
}

export class IdentityService extends Service {
  constructor(ctx, { pool, secret }) {
    super(ctx, 'identity');
    this.pool = pool;
    this.secret = secret || process.env.NEIGONG_JWT_SECRET || 'neigong-data-oss-secret-2026';
  }

  issueToken(user) {
    return signJwt({ sub: user.id, username: user.username, is_admin: Boolean(user.is_admin) }, this.secret);
  }

  async authenticateRequest(headers) {
    const token = extractBearer(headers);
    const payload = verifyJwt(token, this.secret);
    const { rows } = await this.pool.query(
      `SELECT id, username, full_name, email, is_admin, can_create_project, is_active
       FROM public.ng_users WHERE id = $1 LIMIT 1`,
      [payload.sub],
    );
    const user = rows[0];
    if (!user || !user.is_active) {
      throw Object.assign(new Error('用户不存在或已被停用'), { status: 401 });
    }
    return {
      userId: user.id,
      username: user.username,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        email: user.email,
        isAdmin: Boolean(user.is_admin),
        is_admin: Boolean(user.is_admin),
        can_create_project: Boolean(user.can_create_project || user.is_admin),
        is_active: Boolean(user.is_active),
      },
    };
  }

  async authorizeRequest(headers, projectId, { permissions = [] } = {}) {
    const principal = await this.authenticateRequest(headers);
    const { rows: projRows } = await this.pool.query(
      `SELECT id, name FROM public.ng_projects WHERE id = $1 LIMIT 1`,
      [projectId],
    );
    if (!projRows.length) {
      throw Object.assign(new Error('项目不存在'), { status: 404 });
    }
    if (principal.user.isAdmin) {
      const adminRole = roleDefinition('project_admin');
      return {
        ...principal,
        projectId,
        role: adminRole.code,
        roleName: adminRole.name,
        permissions: [...adminRole.permissions],
      };
    }
    const { rows: memRows } = await this.pool.query(
      `SELECT role FROM public.ng_project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
      [projectId, principal.userId],
    );
    if (!memRows.length) {
      throw Object.assign(new Error('您不是该项目成员'), { status: 403 });
    }
    const role = roleDefinition(memRows[0].role);
    const needed = Array.isArray(permissions) ? permissions : [permissions];
    if (needed.length && !needed.every((p) => role.permissions.includes(p))) {
      throw Object.assign(new Error('当前角色权限不足'), { status: 403 });
    }
    return {
      ...principal,
      projectId,
      role: role.code,
      roleName: role.name,
      permissions: [...role.permissions],
    };
  }
}

export function createIdentityPlugin({ pool, secret }) {
  return {
    name: 'neigong-data-identity',
    apply(ctx) {
      new IdentityService(ctx, { pool, secret });
    },
  };
}
