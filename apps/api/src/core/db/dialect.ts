import type { ColumnType, ColumnTypeArgs, Dialect, SqlValue } from './types.js';

function encodeCommon(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

export const sqliteDialect: Dialect = {
  name: 'sqlite',
  quoteIdent: (id) => `"${id.replace(/"/g, '""')}"`,
  placeholder: () => '?',
  autoIncrement: () => 'INTEGER PRIMARY KEY AUTOINCREMENT',
  now: () => "strftime('%Y-%m-%dT%H:%M:%fZ','now')",
  supportsReturning: true,
  columnType(type: ColumnType, args: ColumnTypeArgs): string {
    switch (type) {
      case 'uuid':
        return 'TEXT';
      case 'string':
        return `VARCHAR(${args.length ?? 255})`;
      case 'text':
        return 'TEXT';
      case 'integer':
        return 'INTEGER';
      case 'bigint':
        return 'INTEGER';
      case 'decimal':
        return `NUMERIC(${args.precision ?? 18},${args.scale ?? 2})`;
      case 'boolean':
        // SQLite não tem BOOLEAN nativo: 0/1 com CHECK garante a semântica.
        return 'INTEGER';
      case 'timestamp':
        return 'TEXT';
      case 'json':
        return 'TEXT';
    }
  },
  encode(value: unknown): SqlValue {
    if (typeof value === 'boolean') return value ? 1 : 0;
    return encodeCommon(value);
  },
};

export const postgresDialect: Dialect = {
  name: 'postgres',
  quoteIdent: (id) => `"${id.replace(/"/g, '""')}"`,
  placeholder: (index) => `$${index + 1}`,
  autoIncrement: () => 'BIGSERIAL PRIMARY KEY',
  now: () => 'now()',
  supportsReturning: true,
  columnType(type: ColumnType, args: ColumnTypeArgs): string {
    switch (type) {
      case 'uuid':
        return 'UUID';
      case 'string':
        return `VARCHAR(${args.length ?? 255})`;
      case 'text':
        return 'TEXT';
      case 'integer':
        return 'INTEGER';
      case 'bigint':
        return 'BIGINT';
      case 'decimal':
        return `NUMERIC(${args.precision ?? 18},${args.scale ?? 2})`;
      case 'boolean':
        return 'BOOLEAN';
      case 'timestamp':
        return 'TIMESTAMPTZ';
      case 'json':
        return 'JSONB';
    }
  },
  encode: encodeCommon,
};

export const mysqlDialect: Dialect = {
  name: 'mysql',
  quoteIdent: (id) => `\`${id.replace(/`/g, '``')}\``,
  placeholder: () => '?',
  autoIncrement: () => 'BIGINT AUTO_INCREMENT PRIMARY KEY',
  now: () => 'CURRENT_TIMESTAMP(6)',
  supportsReturning: false,
  columnType(type: ColumnType, args: ColumnTypeArgs): string {
    switch (type) {
      case 'uuid':
        return 'CHAR(36)';
      case 'string':
        return `VARCHAR(${args.length ?? 255})`;
      case 'text':
        return 'TEXT';
      case 'integer':
        return 'INT';
      case 'bigint':
        return 'BIGINT';
      case 'decimal':
        return `DECIMAL(${args.precision ?? 18},${args.scale ?? 2})`;
      case 'boolean':
        return 'TINYINT(1)';
      case 'timestamp':
        return 'DATETIME(6)';
      case 'json':
        return 'JSON';
    }
  },
  encode(value: unknown): SqlValue {
    if (typeof value === 'boolean') return value ? 1 : 0;
    return encodeCommon(value);
  },
};

/**
 * Reescreve `?` posicional para o estilo do dialeto alvo.
 * Os repositórios escrevem sempre com `?`; o dialeto traduz.
 */
export function rewritePlaceholders(sql: string, dialect: Dialect): string {
  if (dialect.placeholder(0) === '?') return sql;
  let index = 0;
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    if (ch === '?' && !inSingle && !inDouble) {
      out += dialect.placeholder(index);
      index += 1;
    } else {
      out += ch;
    }
  }
  return out;
}
