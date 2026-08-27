import type { DatabaseConnection, SqlValue } from '../db/types.js';
import type { Columns, Entity, Insert, Model, Update } from './entity.js';

/* ------------------------------------------------------------------ *
 * Criterios
 * ------------------------------------------------------------------ */

export type Comparison<T> =
  | { readonly eq: T }
  | { readonly ne: T }
  | { readonly gt: T }
  | { readonly gte: T }
  | { readonly lt: T }
  | { readonly lte: T }
  | { readonly in: readonly T[] }
  | { readonly notIn: readonly T[] }
  | { readonly like: string }
  | { readonly isNull: boolean };

export type Criterion<T> = T | Comparison<T>;

export type Where<M> = { readonly [K in keyof M]?: Criterion<M[K]> };

export type Direction = 'asc' | 'desc';

export interface FindOptions<M> {
  readonly orderBy?: readonly (keyof M & string)[] | readonly { column: keyof M & string; direction: Direction }[];
  readonly limit?: number;
  readonly offset?: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly pages: number;
}

function isComparison(value: unknown): value is Comparison<unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 1 &&
    ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'like', 'isNull'].includes(keys[0]!)
  );
}

/* ------------------------------------------------------------------ *
 * Repositorio
 * ------------------------------------------------------------------ */

/**
 * CRUD tipado sobre uma entidade.
 *
 * Cobre o feijao com arroz: buscar por id, filtrar, inserir (inclusive em
 * lote), atualizar, remover e paginar. Consulta pesada - join, agregacao,
 * relatorio - e trabalho do query builder em `core/db/query.ts`.
 */
export class Repository<E extends Entity<Columns>> {
  constructor(
    private readonly connection: DatabaseConnection,
    readonly entity: E,
  ) {}

  /** Mesmo repositorio ligado a uma transacao em andamento. */
  withConnection(connection: DatabaseConnection): Repository<E> {
    return new Repository(connection, this.entity);
  }

  private q(identifier: string): string {
    return this.connection.dialect.quoteIdent(identifier);
  }

  private get table(): string {
    return this.q(this.entity.table);
  }

  private encode(column: string, value: unknown): SqlValue {
    return this.entity.dehydrate({ [column]: value })[column] as SqlValue;
  }

  private buildWhere(where?: Where<Model<E>>): { sql: string; params: SqlValue[] } {
    if (!where) return { sql: '', params: [] };
    const clauses: string[] = [];
    const params: SqlValue[] = [];

    for (const [column, criterion] of Object.entries(where)) {
      if (criterion === undefined) continue;
      if (!(column in this.entity.columns)) continue;
      const field = this.q(column);

      if (criterion === null) {
        clauses.push(`${field} IS NULL`);
        continue;
      }

      if (!isComparison(criterion)) {
        clauses.push(`${field} = ?`);
        params.push(this.encode(column, criterion));
        continue;
      }

      const [operator, operand] = Object.entries(criterion)[0]!;
      switch (operator) {
        case 'eq':
          clauses.push(`${field} = ?`);
          params.push(this.encode(column, operand));
          break;
        case 'ne':
          clauses.push(`${field} <> ?`);
          params.push(this.encode(column, operand));
          break;
        case 'gt':
        case 'gte':
        case 'lt':
        case 'lte': {
          const symbol = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[operator]!;
          clauses.push(`${field} ${symbol} ?`);
          params.push(this.encode(column, operand));
          break;
        }
        case 'in':
        case 'notIn': {
          const list = operand as readonly unknown[];
          if (list.length === 0) {
            clauses.push(operator === 'in' ? '1 = 0' : '1 = 1');
            break;
          }
          clauses.push(`${field} ${operator === 'in' ? 'IN' : 'NOT IN'} (${list.map(() => '?').join(', ')})`);
          params.push(...list.map((item) => this.encode(column, item)));
          break;
        }
        case 'like':
          clauses.push(`${field} LIKE ?`);
          params.push(String(operand));
          break;
        case 'isNull':
          clauses.push(operand ? `${field} IS NULL` : `${field} IS NOT NULL`);
          break;
      }
    }

    return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params };
  }

  private buildOrder(options?: FindOptions<Model<E>>): string {
    const orderBy = options?.orderBy;
    if (!orderBy || orderBy.length === 0) return '';
    const parts = (orderBy as readonly unknown[]).map((entry) =>
      typeof entry === 'string'
        ? this.q(entry)
        : `${this.q((entry as { column: string }).column)} ${(entry as { direction: Direction }).direction.toUpperCase()}`,
    );
    return ` ORDER BY ${parts.join(', ')}`;
  }

  private buildLimit(options?: FindOptions<Model<E>>): { sql: string; params: SqlValue[] } {
    const params: SqlValue[] = [];
    let sql = '';
    if (options?.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }
    if (options?.offset !== undefined) {
      // Todo dialeto alvo exige LIMIT antes de OFFSET.
      if (sql === '') {
        sql += ' LIMIT ?';
        params.push(Number.MAX_SAFE_INTEGER);
      }
      sql += ' OFFSET ?';
      params.push(options.offset);
    }
    return { sql, params };
  }

  /* ---------------- leitura ---------------- */

  async findMany(where?: Where<Model<E>>, options?: FindOptions<Model<E>>): Promise<Model<E>[]> {
    const clause = this.buildWhere(where);
    const limit = this.buildLimit(options);
    const rows = await this.connection.query<Record<string, unknown>>(
      `SELECT * FROM ${this.table}${clause.sql}${this.buildOrder(options)}${limit.sql}`,
      [...clause.params, ...limit.params],
    );
    return rows.map((row) => this.entity.hydrate(row) as Model<E>);
  }

  async findOne(where: Where<Model<E>>, options?: FindOptions<Model<E>>): Promise<Model<E> | null> {
    const rows = await this.findMany(where, { ...options, limit: 1 });
    return rows[0] ?? null;
  }

  async findById(id: string | number): Promise<Model<E> | null> {
    const key = this.requireIdColumn();
    return this.findOne({ [key]: id } as Where<Model<E>>);
  }

  async exists(where: Where<Model<E>>): Promise<boolean> {
    return (await this.count(where)) > 0;
  }

  async count(where?: Where<Model<E>>): Promise<number> {
    const clause = this.buildWhere(where);
    const row = await this.connection.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM ${this.table}${clause.sql}`,
      clause.params,
    );
    return Number(row?.total ?? 0);
  }

  async paginate(
    where: Where<Model<E>> | undefined,
    options: { page?: number; pageSize?: number; orderBy?: FindOptions<Model<E>>['orderBy'] } = {},
  ): Promise<Page<Model<E>>> {
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(Math.max(1, options.pageSize ?? 25), 200);
    const total = await this.count(where);
    const items = await this.findMany(where, {
      orderBy: options.orderBy,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  /* ---------------- escrita ---------------- */

  private requireIdColumn(): string {
    if (!this.entity.idColumn) {
      throw new Error(`A entidade "${this.entity.table}" nao tem chave primaria simples.`);
    }
    return this.entity.idColumn;
  }

  async insert(values: Insert<E>): Promise<Model<E>> {
    const complete = this.entity.applyDefaults(values as Record<string, unknown>);
    const encoded = this.entity.dehydrate(complete);
    const columns = Object.keys(encoded);

    await this.connection.execute(
      `INSERT INTO ${this.table} (${columns.map((c) => this.q(c)).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map((c) => encoded[c] as SqlValue),
    );

    if (this.entity.idColumn && complete[this.entity.idColumn] !== undefined) {
      const created = await this.findById(complete[this.entity.idColumn] as string);
      if (created) return created;
    }
    return this.entity.hydrate(complete) as Model<E>;
  }

  /**
   * Insert em lote, em blocos - para carga inicial, importacao e seed.
   * Um unico comando por bloco: e o que separa "rapido" de "aceitavel".
   */
  async insertMany(rows: readonly Insert<E>[], chunkSize = 200): Promise<number> {
    if (rows.length === 0) return 0;
    const prepared = rows.map((row) => this.entity.dehydrate(this.entity.applyDefaults(row as Record<string, unknown>)));
    const columns = this.entity.columnNames.filter((name) => prepared.some((row) => row[name] !== undefined));
    const columnList = columns.map((c) => this.q(c)).join(', ');
    let inserted = 0;

    for (let start = 0; start < prepared.length; start += chunkSize) {
      const chunk = prepared.slice(start, start + chunkSize);
      const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
      const params = chunk.flatMap((row) => columns.map((column) => (row[column] ?? null) as SqlValue));
      const result = await this.connection.execute(
        `INSERT INTO ${this.table} (${columnList}) VALUES ${placeholders}`,
        params,
      );
      inserted += result.changes || chunk.length;
    }

    return inserted;
  }

  async updateWhere(where: Where<Model<E>>, values: Update<E>): Promise<number> {
    const encoded = this.entity.dehydrate(values as Record<string, unknown>);
    const columns = Object.keys(encoded);
    if (columns.length === 0) return 0;

    const clause = this.buildWhere(where);
    const result = await this.connection.execute(
      `UPDATE ${this.table} SET ${columns.map((c) => `${this.q(c)} = ?`).join(', ')}${clause.sql}`,
      [...columns.map((c) => encoded[c] as SqlValue), ...clause.params],
    );
    return result.changes;
  }

  async update(id: string | number, values: Update<E>): Promise<Model<E> | null> {
    const key = this.requireIdColumn();
    const changed = await this.updateWhere({ [key]: id } as Where<Model<E>>, values);
    return changed === 0 ? null : this.findById(id);
  }

  async deleteWhere(where: Where<Model<E>>): Promise<number> {
    const clause = this.buildWhere(where);
    const result = await this.connection.execute(`DELETE FROM ${this.table}${clause.sql}`, clause.params);
    return result.changes;
  }

  async delete(id: string | number): Promise<boolean> {
    const key = this.requireIdColumn();
    return (await this.deleteWhere({ [key]: id } as Where<Model<E>>)) > 0;
  }

  /** Insere ou atualiza conforme o conflito nas colunas informadas. */
  async upsert(values: Insert<E>, conflictColumns: readonly (keyof Model<E> & string)[]): Promise<void> {
    const complete = this.entity.applyDefaults(values as Record<string, unknown>);
    const encoded = this.entity.dehydrate(complete);
    const columns = Object.keys(encoded);
    const updatable = columns.filter((column) => !conflictColumns.includes(column as never));

    const insertSql = `INSERT INTO ${this.table} (${columns.map((c) => this.q(c)).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`;
    const params = columns.map((c) => encoded[c] as SqlValue);

    if (this.connection.dialect.name === 'mysql') {
      await this.connection.execute(
        `${insertSql} ON DUPLICATE KEY UPDATE ${updatable.map((c) => `${this.q(c)} = VALUES(${this.q(c)})`).join(', ')}`,
        params,
      );
      return;
    }

    const target = conflictColumns.map((c) => this.q(c)).join(', ');
    const setClause = updatable.map((c) => `${this.q(c)} = excluded.${this.q(c)}`).join(', ');
    await this.connection.execute(
      `${insertSql} ON CONFLICT (${target}) DO ${updatable.length ? `UPDATE SET ${setClause}` : 'NOTHING'}`,
      params,
    );
  }
}

/** Atalho: `const users = repository(ctx.db, userEntity)`. */
export function repository<E extends Entity<Columns>>(connection: DatabaseConnection, entity: E): Repository<E> {
  return new Repository(connection, entity);
}
