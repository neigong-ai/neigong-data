/**
 * SQL-level Row-Level Security (RLS) engine for NeiGong-Data.
 *
 * Enforces identity-bound row isolation INSIDE the SQL query via inline subquery
 * rewriting BEFORE execution, so aggregates (SUM / COUNT / AVG) and GROUP BY
 * cannot leak cross-tenant or cross-department data.
 *
 * Security invariants:
 * - Fail-Closed (HTTP 403 / JSON-RPC -32003) when a non-admin caller lacks the
 *   required identity claim on a referenced RLS-protected table.
 * - Rejects comma-join references to RLS-protected tables to prevent rewrite bypass.
 * - Strict identifier validation for rls_column and SQL string escaping for claims.
 */

export const VALID_RLS_CLAIMS = new Set(['dept', 'username', 'email', 'sub']);
const VALID_COL_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const SQL_KEYWORDS = new Set([
  'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'HAVING', 'JOIN', 'INNER',
  'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL', 'ON', 'USING',
  'UNION', 'EXCEPT', 'INTERSECT', 'WINDOW', 'FETCH', 'FOR', 'INTO', 'SET',
  'VALUES', 'SELECT', 'FROM', 'WHEN', 'THEN', 'ELSE', 'END', 'AND', 'OR',
  'AS', 'QUALIFY', 'RETURNING',
]);

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function quoteIdent(ident, dbType) {
  return dbType === 'mysql' ? `\`${ident}\`` : `"${ident}"`;
}

function escapeSqlLiteral(val) {
  return `'${String(val).replace(/'/g, "''")}'`;
}

function maskStringLiterals(sql) {
  const strings = [];
  const masked = String(sql || '').replace(/'(?:''|[^'])*'/g, (match) => {
    const idx = strings.length;
    strings.push(match);
    return `__NG_RLS_STR_${idx}__`;
  });
  return { masked, strings };
}

function restoreStringLiterals(sql, strings) {
  return String(sql || '').replace(/__NG_RLS_STR_(\d+)__/g, (_, i) => strings[Number(i)] ?? "''");
}

function buildTablePattern(tbl) {
  const t = escapeRegExp(tbl.table_name);
  const s = tbl.schema_name ? escapeRegExp(tbl.schema_name) : '';
  const quotedTable = `(?:["\`]?${t}["\`]?)`;
  const tableRef = s
    ? `(?:(?:["\`]?${s}["\`]?\\s*\\.\\s*)?${quotedTable})`
    : quotedTable;
  // Matches: FROM|JOIN <tableRef> [optional [AS] <alias>]
  return new RegExp(
    `(\\b(?:FROM|JOIN)\\s+)(${tableRef})(?:\\s+(?:(AS)\\s+)?(["\`]?[a-zA-Z_][a-zA-Z0-9_]*["\`]?))?`,
    'gi',
  );
}

/**
 * Validate and normalize RLS rule fields from API payloads.
 */
export function normalizeRlsConfig({ rls_column, rls_claim, rls_bypass_admin }) {
  let col = null;
  if (rls_column !== undefined && rls_column !== null) {
    const trimmed = String(rls_column).trim();
    if (trimmed !== '' && !VALID_COL_RE.test(trimmed)) {
      throw Object.assign(new Error('行级安全隔离字段名仅允许字母、数字与下划线，且不能以数字开头'), { status: 422 });
    }
    col = trimmed;
  }

  let claim = null;
  if (rls_claim !== undefined && rls_claim !== null) {
    const c = String(rls_claim).trim().toLowerCase();
    if (c && !VALID_RLS_CLAIMS.has(c)) {
      throw Object.assign(new Error(`不支持的行级安全身份属性：${c}（仅支持 dept / username / email / sub）`), { status: 422 });
    }
    claim = c || 'dept';
  }

  const bypass = typeof rls_bypass_admin === 'boolean' ? rls_bypass_admin : null;
  return { rls_column: col, rls_claim: claim, rls_bypass_admin: bypass };
}

/**
 * Rewrite a read-only SQL query to inject RLS predicates for any referenced
 * protected tables.
 *
 * @param {object} opts
 * @param {string} opts.sql
 * @param {string} opts.dbType
 * @param {Array<object>} opts.tables - rows from public.ng_table_schemas
 * @param {object|null} opts.rlsContext - { isAdmin, dept, username, email, sub }
 * @returns {{ sql: string, rls_applied: Array<object> }}
 */
export function applyRowLevelSecurity({ sql, dbType = 'postgresql', tables = [], rlsContext = null }) {
  if (!rlsContext || !Array.isArray(tables) || !tables.length) {
    return { sql, rls_applied: [] };
  }

  const protectedTables = tables.filter(
    (t) => t && t.is_enabled !== false && String(t.rls_column || '').trim() !== '',
  );
  if (!protectedTables.length) {
    return { sql, rls_applied: [] };
  }

  const { masked, strings } = maskStringLiterals(sql);
  let rewritten = masked;
  const rlsApplied = [];

  for (const tbl of protectedTables) {
    const rlsCol = String(tbl.rls_column || '').trim();
    if (!VALID_COL_RE.test(rlsCol)) {
      throw Object.assign(
        new Error(`行级安全配置异常：表「${tbl.table_name}」的隔离字段名无效`),
        { status: 500, rpcCode: -32603 },
      );
    }
    const rlsClaim = VALID_RLS_CLAIMS.has(String(tbl.rls_claim || '').toLowerCase())
      ? String(tbl.rls_claim).toLowerCase()
      : 'dept';
    const bypassAdmin = tbl.rls_bypass_admin !== false;

    const pattern = buildTablePattern(tbl);
    let matchedCount = 0;

    // First pass: check if this table is referenced in FROM / JOIN
    const nextSql = rewritten.replace(pattern, (fullMatch, kw, tableRef, asKw, maybeAlias) => {
      // Check if maybeAlias is actually a SQL clause keyword (e.g. WHERE, GROUP, ORDER, LIMIT)
      let aliasToken = '';
      let trailingKw = '';
      if (maybeAlias) {
        const bare = maybeAlias.replace(/^["`]|["`]$/g, '').toUpperCase();
        if (!asKw && SQL_KEYWORDS.has(bare)) {
          trailingKw = ` ${maybeAlias}`;
        } else {
          aliasToken = maybeAlias;
        }
      }

      matchedCount += 1;

      if (rlsContext.isAdmin && bypassAdmin) {
        return fullMatch;
      }

      const claimVal = String(rlsContext[rlsClaim] ?? '').trim();
      if (!claimVal) {
        throw Object.assign(
          new Error(
            `行级安全拦截（Fail-Closed）：表「${tbl.display_name || tbl.table_name}」要求身份属性 ${rlsClaim}，但当前身份未提供有效值`,
          ),
          { status: 403, rpcCode: -32003 },
        );
      }

      const quotedCol = quoteIdent(rlsCol, dbType);
      const literalVal = escapeSqlLiteral(claimVal);
      const effectiveAlias = aliasToken || quoteIdent(tbl.table_name, dbType);
      return `${kw}(SELECT * FROM ${tableRef} WHERE ${quotedCol} = ${literalVal}) AS ${effectiveAlias}${trailingKw}`;
    });

    if (matchedCount > 0) {
      rewritten = nextSql;
      if (rlsContext.isAdmin && bypassAdmin) {
        rlsApplied.push({
          table: tbl.table_name,
          column: rlsCol,
          claim: rlsClaim,
          bypassed: 'admin',
        });
      } else {
        rlsApplied.push({
          table: tbl.table_name,
          column: rlsCol,
          claim: rlsClaim,
          value: String(rlsContext[rlsClaim] ?? '').trim(),
          rewritten_refs: matchedCount,
        });
      }
      continue;
    }

    // Anti-bypass check: detect comma-join reference to a protected table (e.g. FROM a, protected_tbl)
    const commaRefPattern = new RegExp(
      `,\\s*(?:["\`]?${escapeRegExp(tbl.schema_name || '')}["\`]?\\s*\\.\\s*)?["\`]?${escapeRegExp(tbl.table_name)}["\`]?(?:\\s|$|,|\\)|;)`,
      'i',
    );
    if (commaRefPattern.test(rewritten)) {
      if (!(rlsContext.isAdmin && bypassAdmin)) {
        throw Object.assign(
          new Error(
            `行级安全拦截（Fail-Closed）：表「${tbl.display_name || tbl.table_name}」已启用行级隔离，禁止使用逗号隐式连接，请改用显式 JOIN`,
          ),
          { status: 403, rpcCode: -32003 },
        );
      }
    }
  }

  return {
    sql: restoreStringLiterals(rewritten, strings),
    rls_applied: rlsApplied,
  };
}
