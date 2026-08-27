import {
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection as KyselyConnection,
  type DatabaseIntrospector,
  type Dialect as KyselyDialect,
  type DialectAdapter,
  type Driver,
  type QueryCompiler,
  type QueryResult,
  type TransactionSettings,
} from 'kysely';
import type { DatabaseConnection, SqlValue } from './types.js';

/** O Kysely usa `any` na sua propria interface de Dialect; isolamos aqui. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KyselyAny = any;

/**
 * Ponte entre o Kysely e a nossa interface de conexao.
 *
 * O Kysely e o query builder das consultas pesadas - join, agregacao,
 * subconsulta, relatorio. Como ele fala com o banco atraves de um `Driver`,
 * basta implementar esse driver por cima do `DatabaseConnection` para que
 * TODO banco com conector registrado ganhe consultas tipadas de graca.
 */

class ConnectorConnection implements KyselyConnection {
  constructor(private readonly connection: DatabaseConnection) {}

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const params = compiled.parameters as readonly SqlValue[];
    const node = compiled.query as { kind?: string; returning?: unknown };
    const returnsRows = node.kind === 'SelectQueryNode' || node.returning !== undefined;

    if (returnsRows) {
      const rows = await this.connection.query<Record<string, unknown>>(compiled.sql, params);
      return { rows: rows as R[] };
    }

    const result = await this.connection.execute(compiled.sql, params);
    return {
      rows: [],
      numAffectedRows: BigInt(result.changes),
      insertId: result.lastInsertId == null ? undefined : BigInt(result.lastInsertId),
    };
  }

  // eslint-disable-next-line require-yield
  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error('Streaming nao e suportado por este driver. Use LIMIT/OFFSET ou paginacao por cursor.');
  }
}

class ConnectorDriver implements Driver {
  constructor(private readonly connection: DatabaseConnection) {}

  async init(): Promise<void> {}

  async acquireConnection(): Promise<KyselyConnection> {
    return new ConnectorConnection(this.connection);
  }

  async beginTransaction(_conn: KyselyConnection, _settings: TransactionSettings): Promise<void> {
    // A transacao pertence ao connector, nao ao Kysely: o SQLite sincroniza as
    // suas e o Postgres precisa fixar o mesmo client do pool. Use
    // `connection.transaction(tx => ...)` e construa o builder com `tx`.
    throw new Error(
      'Use connection.transaction(async (tx) => { const qb = createQueryBuilder(tx); ... }) em vez de db.transaction() do Kysely.',
    );
  }

  async commitTransaction(): Promise<void> {}
  async rollbackTransaction(): Promise<void> {}
  async releaseConnection(): Promise<void> {}
  async destroy(): Promise<void> {}
}

function partsFor(dialectName: string): {
  adapter: () => DialectAdapter;
  compiler: () => QueryCompiler;
  introspector: (db: Kysely<KyselyAny>) => DatabaseIntrospector;
} {
  switch (dialectName) {
    case 'postgres':
      return {
        adapter: () => new PostgresAdapter(),
        compiler: () => new PostgresQueryCompiler(),
        introspector: (db) => new PostgresIntrospector(db),
      };
    case 'mysql':
      return {
        adapter: () => new MysqlAdapter(),
        compiler: () => new MysqlQueryCompiler(),
        introspector: (db) => new MysqlIntrospector(db),
      };
    default:
      return {
        adapter: () => new SqliteAdapter(),
        compiler: () => new SqliteQueryCompiler(),
        introspector: (db) => new SqliteIntrospector(db),
      };
  }
}

export class ConnectorDialect implements KyselyDialect {
  private readonly parts: ReturnType<typeof partsFor>;

  constructor(private readonly connection: DatabaseConnection) {
    this.parts = partsFor(connection.dialect.name);
  }

  createAdapter(): DialectAdapter {
    return this.parts.adapter();
  }

  createDriver(): Driver {
    return new ConnectorDriver(this.connection);
  }

  createQueryCompiler(): QueryCompiler {
    return this.parts.compiler();
  }

  createIntrospector(db: Kysely<KyselyAny>): DatabaseIntrospector {
    return this.parts.introspector(db);
  }
}

const cache = new WeakMap<DatabaseConnection, Kysely<KyselyAny>>();

/**
 * Query builder tipado para a conexao informada.
 *
 * O resultado e memorizado por conexao, entao chamar dentro de um handler e
 * barato. Dentro de uma transacao, passe a conexao da transacao.
 */
export function createQueryBuilder<DB>(connection: DatabaseConnection): Kysely<DB> {
  const cached = cache.get(connection);
  if (cached) return cached as Kysely<DB>;

  const instance = new Kysely<DB>({ dialect: new ConnectorDialect(connection) });
  cache.set(connection, instance);
  return instance;
}

export { sql } from 'kysely';
export type { Kysely };
