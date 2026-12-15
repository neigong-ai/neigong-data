import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';

function deriveKey(rawSecret) {
  const secret = String(rawSecret || process.env.NEIGONG_SECRET_KEY || process.env.NEIGONG_JWT_SECRET || 'neigong-data-oss-secret-change-me');
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain, rawSecret) {
  const s = String(plain ?? '');
  if (!s) return '';
  if (s.startsWith(PREFIX)) return s;
  const key = deriveKey(rawSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
}

export function decryptSecret(stored, rawSecret) {
  const s = String(stored ?? '');
  if (!s || !s.startsWith(PREFIX)) return s;
  const parts = s.slice(PREFIX.length).split(':');
  if (parts.length !== 3) return s;
  try {
    const key = deriveKey(rawSecret);
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ct = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function isEncryptedSecret(val) {
  return typeof val === 'string' && val.startsWith(PREFIX);
}

// ==================== Column-Level Data Masking Guard ====================
export const MASK_RULES = Object.freeze([
  { value: 'none', label: '明文可见' },
  { value: 'phone', label: '手机号掩码 (138****5678)' },
  { value: 'id_card', label: '证件号掩码 (110101********1234)' },
  { value: 'name', label: '姓名脱敏 (张*)' },
  { value: 'email', label: '邮箱掩码 (a***@corp.com)' },
  { value: 'hide_detail', label: '仅聚合·禁明细 ([受控脱敏])' },
]);

export function maskCellValue(value, rule) {
  if (value === null || value === undefined || value === '' || !rule || rule === 'none') return value;
  const str = String(value);
  if (rule === 'hide_detail') return '[受控字段·仅聚合]';
  if (rule === 'phone') {
    if (str.length >= 7) return `${str.slice(0, 3)}****${str.slice(-4)}`;
    return '****';
  }
  if (rule === 'id_card') {
    if (str.length >= 10) return `${str.slice(0, 6)}${'*'.repeat(Math.max(4, str.length - 10))}${str.slice(-4)}`;
    return '********';
  }
  if (rule === 'name') {
    if (str.length <= 1) return '*';
    if (str.length === 2) return `${str[0]}*`;
    return `${str[0]}${'*'.repeat(str.length - 1)}`;
  }
  if (rule === 'email') {
    const at = str.indexOf('@');
    if (at <= 1) return '***@***';
    return `${str[0]}***${str.slice(at)}`;
  }
  return value;
}

/**
 * Load active column masking rules for a datasource from ng_datasource_tables.
 * Returns Map<lowerCaseColName, maskRule>.
 */
export async function loadDatasourceMaskRules(pool, projectId, datasourceId) {
  const map = new Map();
  if (!pool || !datasourceId) return map;
  const { rows } = await pool.query(
    `SELECT columns_json FROM public.ng_table_schemas WHERE project_id=$1 AND datasource_id=$2`,
    [projectId, datasourceId],
  );
  for (const r of rows) {
    for (const c of r.columns_json || []) {
      const rule = String(c?.mask_rule || 'none');
      if (rule && rule !== 'none' && c?.name) {
        map.set(String(c.name).toLowerCase(), rule);
      }
    }
  }
  return map;
}

export function applyColumnMasking(rows, maskMap) {
  if (!Array.isArray(rows) || !rows.length || !maskMap || !maskMap.size) {
    return { rows: rows || [], masked_columns: [] };
  }
  const maskedSet = new Set();
  const nextRows = rows.map((row) => {
    let changed = false;
    const copy = { ...row };
    for (const key of Object.keys(copy)) {
      const rule = maskMap.get(key.toLowerCase());
      if (rule && rule !== 'none') {
        copy[key] = maskCellValue(copy[key], rule);
        maskedSet.add(key);
        changed = true;
      }
    }
    return changed ? copy : row;
  });
  return { rows: nextRows, masked_columns: [...maskedSet] };
}
