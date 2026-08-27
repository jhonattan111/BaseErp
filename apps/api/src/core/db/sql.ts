import type { DatabaseConnection, SqlValue } from './types.js';

/**
 * Helpers minimos de SQL. Nao e um ORM de proposito geral: e o suficiente para
 * que os repositorios escrevam SQL legivel sem repetir a montagem de INSERT,
 * UPDATE e clausulas IN.
 */

export type Row = Record<string, unknown>;

function quote(connection: DatabaseConnection, identifier: string): string {
  return connection.dialect.quoteIdent(identifier);
}

export async function insert(
  connection: DatabaseConnection,
  table: string,
  values: Record<string, unknown>,
): Promise<void> {
  const keys = Object.keys(values);
  const columns = keys.map((k) => quote(connection, k)).join(', ');
  const placeholders = keys.map(() => '?').join(', ');
  await connection.execute(
    `INSERT INTO ${quote(connection, table)} (${columns}) VALUES (${placeholders})`,
    keys.map((k) => values[k] as SqlValue),
  );
}

export async function update(
  connection: DatabaseConnection,
  table: string,
  values: Record<string, unknown>,
  where: Record<string, unknown>,
): Promise<number> {
  const setKeys = Object.keys(values);
  const whereKeys = Object.keys(where);
  if (setKeys.length === 0) return 0;
  const setClause = setKeys.map((k) => `${quote(connection, k)} = ?`).join(', ');
  const whereClause = whereKeys.map((k) => `${quote(connection, k)} = ?`).join(' AND ');
  const params = [...setKeys.map((k) => values[k]), ...whereKeys.map((k) => where[k])] as SqlValue[];
  const result = await connection.execute(
    `UPDATE ${quote(connection, table)} SET ${setClause} WHERE ${whereClause}`,
    params,
  );
  return result.changes;
}

export async function remove(
  connection: DatabaseConnection,
  table: string,
  where: Record<string, unknown>,
): Promise<number> {
  const keys = Object.keys(where);
  const clause = keys.map((k) => `${quote(connection, k)} = ?`).join(' AND ');
  const result = await connection.execute(`DELETE FROM ${quote(connection, table)} WHERE ${clause}`, keys.map(
    (k) => where[k],
  ) as SqlValue[]);
  return result.changes;
}

/** Monta `col IN (?, ?, ?)` de forma segura. Devolve null quando a lista e vazia. */
export function inClause(column: string, values: readonly unknown[]): { sql: string; params: SqlValue[] } | null {
  if (values.length === 0) return null;
  return {
    sql: `${column} IN (${values.map(() => '?').join(', ')})`,
    params: values as SqlValue[],
  };
}

/** Compoe uma lista de condicoes opcionais em uma clausula WHERE. */
export class WhereBuilder {
  private readonly clauses: string[] = [];
  readonly params: SqlValue[] = [];

  and(clause: string, ...params: unknown[]): this {
    this.clauses.push(clause);
    this.params.push(...(params as SqlValue[]));
    return this;
  }

  andIf(condition: unknown, clause: string, ...params: unknown[]): this {
    if (condition !== undefined && condition !== null && condition !== '') {
      this.and(clause, ...params);
    }
    return this;
  }

  build(): string {
    return this.clauses.length === 0 ? '' : ` WHERE ${this.clauses.join(' AND ')}`;
  }
}

export function toBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0);
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'object') return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}
