import { existsSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import mysql from 'mysql2/promise';
import XLSX from 'xlsx';
import { decryptSecret } from '../core/crypto.js';

const FORBIDDEN_SQL = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|EXEC|EXECUTE|CALL|MERGE|REPLACE|ATTACH|DETACH|VACUUM|PRAGMA\s+\w+\s*=)\b/i;

export function assertReadOnlySql(sql) {
  const cleaned = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!cleaned) throw Object.assign(new Error('SQL 不能为空'), { status: 422 });
  // Strip single-line and block comments before checking
  const stripped = cleaned.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (stripped.includes(';')) {
    throw Object.assign(new Error('只读安全策略禁止一次执行多条 SQL 语句'), { status: 422 });
  }
  if (!/^(SELECT|WITH|SHOW|EXPLAIN|DESCRIBE|VALUES)\b/i.test(stripped)) {
    throw Object.assign(new Error('仅允许执行只读查询语句（SELECT / WITH / EXPLAIN）'), { status: 422 });
  }
  if (FORBIDDEN_SQL.test(stripped)) {
    throw Object.assign(new Error('检测到非只读写操作关键字，已拦截执行'), { status: 422 });
  }
  return cleaned;
}

export const SUPPORTED_DB_TYPES = Object.freeze([
  { type: 'postgresql', label: 'PostgreSQL', defaultPort: 5432, mode: 'network', description: 'PostgreSQL / VexDB-Lite 关系型数据库' },
  { type: 'mysql', label: 'MySQL', defaultPort: 3306, mode: 'network', description: 'MySQL / MariaDB 关系型数据库' },
  { type: 'sqlite', label: 'SQLite', defaultPort: null, mode: 'file', description: '本地 SQLite 数据库或 CSV/Excel 导入库' },
  { type: 'duckdb', label: 'DuckDB', defaultPort: null, mode: 'file', description: '高性能分析型嵌入式 DuckDB 数据库' },
]);

export async function testConnection(ds) {
  const type = String(ds.db_type || '').toLowerCase();
  const started = Date.now();
  if (type === 'postgresql') {
    const pool = new Pool({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 5432,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      max: 1,
      connectionTimeoutMillis: 4000,
    });
    try {
      const { rows } = await pool.query('SELECT version() AS ver');
      return { ok: true, latency_ms: Date.now() - started, version: rows[0]?.ver || 'PostgreSQL' };
    } finally {
      await pool.end();
    }
  }
  if (type === 'mysql') {
    const conn = await mysql.createConnection({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 3306,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      connectTimeout: 4000,
    });
    try {
      const [rows] = await conn.query('SELECT VERSION() AS ver');
      return { ok: true, latency_ms: Date.now() - started, version: rows[0]?.ver || 'MySQL' };
    } finally {
      await conn.end();
    }
  }
  if (type === 'sqlite') {
    if (!ds.file_path || !existsSync(ds.file_path)) {
      throw Object.assign(new Error('SQLite 数据库文件不存在'), { status: 422 });
    }
    const db = new DatabaseSync(ds.file_path, { open: true, readOnly: true });
    try {
      const row = db.prepare('SELECT sqlite_version() AS ver').get();
      return { ok: true, latency_ms: Date.now() - started, version: `SQLite ${row?.ver || ''}` };
    } finally {
      db.close();
    }
  }
  if (type === 'duckdb') {
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const inst = await DuckDBInstance.create(ds.file_path || ':memory:');
    const conn = await inst.connect();
    try {
      const reader = await conn.runAndReadAll('SELECT version() AS ver');
      const rows = reader.getRowObjects();
      return { ok: true, latency_ms: Date.now() - started, version: `DuckDB ${rows[0]?.ver || ''}` };
    } finally {
      conn.closeSync?.();
    }
  }
  throw Object.assign(new Error(`不支持的数据源类型: ${ds.db_type}`), { status: 422 });
}

export async function runReadOnlyQuery(ds, sql, { maxRows = 500 } = {}) {
  const safeSql = assertReadOnlySql(sql);
  const type = String(ds.db_type || '').toLowerCase();
  const started = Date.now();

  if (type === 'postgresql') {
    const pool = new Pool({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 5432,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout = '15s'");
      const result = await client.query(safeSql);
      await client.query('COMMIT');
      const columns = result.fields.map((f) => f.name);
      const rows = result.rows.slice(0, maxRows);
      return { columns, rows, total_rows: result.rows.length, truncated: result.rows.length > maxRows, elapsed_ms: Date.now() - started };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch {}
      throw Object.assign(new Error(`SQL 执行失败: ${err.message}`), { status: 400 });
    } finally {
      client.release();
      await pool.end();
    }
  }

  if (type === 'mysql') {
    const conn = await mysql.createConnection({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 3306,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      connectTimeout: 5000,
    });
    try {
      const [rows, fields] = await conn.query(safeSql);
      const arr = Array.isArray(rows) ? rows : [];
      const columns = Array.isArray(fields) ? fields.map((f) => f.name) : Object.keys(arr[0] || {});
      return { columns, rows: arr.slice(0, maxRows), total_rows: arr.length, truncated: arr.length > maxRows, elapsed_ms: Date.now() - started };
    } catch (err) {
      throw Object.assign(new Error(`SQL 执行失败: ${err.message}`), { status: 400 });
    } finally {
      await conn.end();
    }
  }

  if (type === 'sqlite') {
    const db = new DatabaseSync(ds.file_path, { open: true, readOnly: true });
    try {
      const arr = db.prepare(safeSql).all();
      const columns = arr.length ? Object.keys(arr[0]) : [];
      return { columns, rows: arr.slice(0, maxRows), total_rows: arr.length, truncated: arr.length > maxRows, elapsed_ms: Date.now() - started };
    } catch (err) {
      throw Object.assign(new Error(`SQL 执行失败: ${err.message}`), { status: 400 });
    } finally {
      db.close();
    }
  }

  if (type === 'duckdb') {
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const inst = await DuckDBInstance.create(ds.file_path || ':memory:');
    const conn = await inst.connect();
    try {
      const reader = await conn.runAndReadAll(safeSql);
      const arr = reader.getRowObjects();
      const columns = arr.length ? Object.keys(arr[0]) : [];
      return { columns, rows: arr.slice(0, maxRows), total_rows: arr.length, truncated: arr.length > maxRows, elapsed_ms: Date.now() - started };
    } catch (err) {
      throw Object.assign(new Error(`SQL 执行失败: ${err.message}`), { status: 400 });
    } finally {
      conn.closeSync?.();
    }
  }

  throw Object.assign(new Error(`不支持的数据源类型: ${ds.db_type}`), { status: 422 });
}

export async function introspectMetadata(ds) {
  const type = String(ds.db_type || '').toLowerCase();
  const tables = [];

  if (type === 'postgresql') {
    const pool = new Pool({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 5432,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    try {
      const { rows: tblRows } = await pool.query(`
        SELECT table_schema, table_name
        FROM information_schema.tables
        WHERE table_type IN ('BASE TABLE', 'VIEW')
          AND table_schema NOT IN ('pg_catalog', 'information_schema')
          AND table_name NOT LIKE 'ng_%'
        ORDER BY table_schema, table_name
        LIMIT 200
      `);
      for (const t of tblRows) {
        const { rows: colRows } = await pool.query(`
          SELECT c.column_name, c.data_type, c.is_nullable,
                 pg_catalog.col_description(format('%I.%I', c.table_schema, c.table_name)::regclass::oid, c.ordinal_position) AS comment
          FROM information_schema.columns c
          WHERE c.table_schema = $1 AND c.table_name = $2
          ORDER BY c.ordinal_position
        `, [t.table_schema, t.table_name]);
        let rowCount = 0;
        try {
          const cnt = await pool.query(`SELECT count(*)::bigint AS n FROM "${t.table_schema.replace(/"/g, '""')}"."${t.table_name.replace(/"/g, '""')}"`);
          rowCount = Number(cnt.rows[0]?.n || 0);
        } catch {}
        tables.push({
          schema_name: t.table_schema,
          table_name: t.table_name,
          row_count: rowCount,
          columns: colRows.map((c) => ({
            name: c.column_name,
            data_type: c.data_type,
            nullable: c.is_nullable === 'YES',
            display_name: '',
            description: c.comment || '',
            code_values: '',
            is_visible: true,
          })),
        });
      }
    } finally {
      await pool.end();
    }
    return tables;
  }

  if (type === 'sqlite') {
    const db = new DatabaseSync(ds.file_path, { open: true, readOnly: true });
    try {
      const tblRows = db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name`).all();
      for (const t of tblRows) {
        const safeName = t.name.replace(/"/g, '""');
        const cols = db.prepare(`PRAGMA table_info("${safeName}")`).all();
        let rowCount = 0;
        try {
          rowCount = Number(db.prepare(`SELECT count(*) AS n FROM "${safeName}"`).get()?.n || 0);
        } catch {}
        tables.push({
          schema_name: 'main',
          table_name: t.name,
          row_count: rowCount,
          columns: cols.map((c) => ({
            name: c.name,
            data_type: c.type || 'TEXT',
            nullable: c.notnull === 0,
            display_name: '',
            description: '',
            code_values: '',
            is_visible: true,
          })),
        });
      }
    } finally {
      db.close();
    }
    return tables;
  }

  if (type === 'mysql') {
    const conn = await mysql.createConnection({
      host: ds.host || '127.0.0.1',
      port: Number(ds.port) || 3306,
      database: ds.database_name,
      user: ds.username,
      password: decryptSecret(ds.password || ''),
      connectTimeout: 5000,
    });
    try {
      const [tblRows] = await conn.query(
        `SELECT TABLE_NAME AS table_name, TABLE_ROWS AS row_count, TABLE_COMMENT AS tbl_comment
         FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME LIMIT 200`,
        [ds.database_name],
      );
      for (const t of tblRows) {
        const [colRows] = await conn.query(
          `SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type, IS_NULLABLE AS is_nullable, COLUMN_COMMENT AS comment
           FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
          [ds.database_name, t.table_name],
        );
        tables.push({
          schema_name: ds.database_name,
          table_name: t.table_name,
          description: t.tbl_comment || '',
          row_count: Number(t.row_count || 0),
          columns: colRows.map((c) => ({
            name: c.column_name,
            data_type: c.data_type,
            nullable: c.is_nullable === 'YES',
            display_name: '',
            description: c.comment || '',
            code_values: '',
            is_visible: true,
          })),
        });
      }
    } finally {
      await conn.end();
    }
    return tables;
  }

  if (type === 'duckdb') {
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const inst = await DuckDBInstance.create(ds.file_path || ':memory:');
    const conn = await inst.connect();
    try {
      const tReader = await conn.runAndReadAll(`SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')`);
      for (const t of tReader.getRowObjects()) {
        const cReader = await conn.runAndReadAll(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema='${t.table_schema}' AND table_name='${t.table_name}' ORDER BY ordinal_position`);
        tables.push({
          schema_name: t.table_schema,
          table_name: t.table_name,
          row_count: 0,
          columns: cReader.getRowObjects().map((c) => ({
            name: c.column_name,
            data_type: c.data_type,
            nullable: c.is_nullable === 'YES',
            display_name: '',
            description: '',
            code_values: '',
            is_visible: true,
          })),
        });
      }
    } finally {
      conn.closeSync?.();
    }
    return tables;
  }

  return tables;
}

function sanitizeIdentifier(name, fallback = 'col') {
  const cleaned = String(name || '')
    .trim()
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Import CSV or XLSX buffer directly into a project-scoped SQLite file */
export function importTabularToSqlite({ buffer, filename, targetDir, dbName }) {
  mkdirSync(targetDir, { recursive: true });
  const ext = extname(filename || '').toLowerCase();
  const safeBase = sanitizeIdentifier(dbName || filename.replace(/\.[^.]+$/, ''), 'uploaded_data');
  const filePath = resolve(join(targetDir, `${safeBase}_${Date.now()}.sqlite`));
  const workbook = XLSX.read(buffer, { type: 'buffer', raw: true });
  const db = new DatabaseSync(filePath);
  const importedTables = [];
  try {
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });
      if (!rows.length) continue;
      const tbl = sanitizeIdentifier(workbook.SheetNames.length === 1 ? safeBase : sheetName, 'sheet_data');
      const rawCols = Object.keys(rows[0]);
      const cols = rawCols.map((c, idx) => sanitizeIdentifier(c, `col_${idx + 1}`));
      const colTypes = cols.map((_, idx) => {
        const rawKey = rawCols[idx];
        const sample = rows.slice(0, 50).map((r) => r[rawKey]).filter((v) => v !== null && v !== '');
        if (sample.length && sample.every((v) => typeof v === 'number' && !Number.isNaN(v))) return 'REAL';
        return 'TEXT';
      });
      const colDefs = cols.map((c, i) => `"${c}" ${colTypes[i]}`).join(', ');
      db.exec(`CREATE TABLE IF NOT EXISTS "${tbl}" (${colDefs})`);
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO "${tbl}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`);
      db.exec('BEGIN');
      for (const r of rows) {
        stmt.run(...rawCols.map((k) => {
          const v = r[k];
          return v === undefined ? null : (typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
        }));
      }
      db.exec('COMMIT');
      importedTables.push({ table_name: tbl, rows: rows.length, columns: cols.length });
    }
  } finally {
    db.close();
  }
  if (!importedTables.length) {
    throw Object.assign(new Error(`文件 ${filename} (${ext}) 未包含有效数据行`), { status: 422 });
  }
  return { filePath, importedTables };
}
