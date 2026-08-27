import { postgresDialect, rewritePlaceholders } from '../dialect.js';
import {
  DatabaseError,
  type DataSourceConfig,
  type DatabaseConnection,
  type DatabaseDriver,
  type ExecuteResult,
  type SqlValue,
} from '../types.js';

export interface PostgresConfig extends DataSourceConfig {
  driver: 'postgres';
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  schema: string;
}

/**
 * Segundo driver do showroom: prova que o nucleo nao depende do SQLite.
 *
 * O pacote `pg` e uma dependencia OPCIONAL - o driver so aparece como
 * disponivel se ele estiver instalado (npm i pg -w @baseerp/api).
 */

type PgQueryResult = { rows: Record<string, unknown>[]; rowCount: number | null };

interface PgClient {
  query(text: string, values?: readonly unknown[]): Promise<PgQueryResult>;
  release(): void;
}

interface PgPool {
  query(text: string, values?: readonly unknown[]): Promise<PgQueryResult>;
  connect(): Promise<PgClient>;
  end(): Promise<void>;
}

type PgModule = { Pool: new (config: Record<string, unknown>) => PgPool };

let cachedModule: PgModule | null | undefined;

async function loadPg(): Promise<PgModule | null> {
  if (cachedModule !== undefined) return cachedModule;
  try {
    const specifier = 'pg';
    const mod = (await import(specifier)) as { default?: PgModule } & PgModule;
    cachedModule = mod.default ?? mod;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

class PostgresConnection implements DatabaseConnection {
  readonly driver = 'postgres';
  readonly dialect = postgresDialect;

  constructor(
    private readonly runner: PgPool | PgClient,
    private readonly pool: PgPool,
    readonly inTransaction = false,
  ) {}

  private async run(sql: string, params: readonly SqlValue[]): Promise<PgQueryResult> {
    const text = rewritePlaceholders(sql, this.dialect);
    try {
      return await this.runner.query(
        text,
        params.map((p) => this.dialect.encode(p)),
      );
    } catch (error) {
      throw new DatabaseError('Postgres: falha ao executar', error, text);
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    const result = await this.run(sql, params);
    return result.rows as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: readonly SqlValue[] = []): Promise<ExecuteResult> {
    const result = await this.run(sql, params);
    return { changes: result.rowCount ?? 0, lastInsertId: null };
  }

  async script(sql: string): Promise<void> {
    await this.runner.query(sql);
  }

  async transaction<T>(fn: (tx: DatabaseConnection) => Promise<T>): Promise<T> {
    if (this.inTransaction) return fn(this);
    const client = await this.pool.connect();
    const tx = new PostgresConnection(client, this.pool, true);
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<void> {
    await this.run('SELECT 1', []);
  }

  async close(): Promise<void> {
    if (this.inTransaction) return;
    await this.pool.end();
  }
}

export const postgresDriver: DatabaseDriver<PostgresConfig> = {
  name: 'postgres',
  displayName: 'PostgreSQL',
  dialect: postgresDialect,
  capabilities: {
    canProvision: true,
    supportsSchemas: true,
    supportsJsonType: true,
    supportsConcurrentWriters: true,
  },
  configFields: [
    { key: 'host', label: 'Host', type: 'string', required: true, placeholder: 'localhost' },
    { key: 'port', label: 'Porta', type: 'number', required: true, placeholder: '5432' },
    { key: 'database', label: 'Banco', type: 'string', required: true },
    { key: 'user', label: 'Usuario', type: 'string', required: true },
    { key: 'password', label: 'Senha', type: 'secret', required: true },
    { key: 'schema', label: 'Schema', type: 'string', required: false, placeholder: 'public' },
    { key: 'ssl', label: 'Usar SSL', type: 'boolean', required: false },
  ],

  async isAvailable() {
    return (await loadPg()) !== null;
  },

  parseConfig(raw: Record<string, unknown>): PostgresConfig {
    for (const key of ['host', 'database', 'user'] as const) {
      const value = raw[key];
      if (typeof value !== 'string' || value.trim() === '') {
        throw new DatabaseError(`Postgres: configuracao exige o campo "${key}".`);
      }
    }
    return {
      driver: 'postgres',
      host: String(raw.host),
      port: Number(raw.port ?? 5432),
      database: String(raw.database),
      user: String(raw.user),
      password: String(raw.password ?? ''),
      ssl: raw.ssl === true || raw.ssl === 'true' || raw.ssl === 1,
      schema: String(raw.schema ?? 'public'),
    };
  },

  redactConfig(config: PostgresConfig) {
    return { ...config, password: config.password ? '********' : '' };
  },

  async connect(config: PostgresConfig): Promise<DatabaseConnection> {
    const pg = await loadPg();
    if (!pg) {
      throw new DatabaseError('Driver postgres indisponivel: instale o pacote pg (npm i pg -w @baseerp/api).');
    }
    const searchPath = config.schema && config.schema !== 'public' ? `-c search_path=${config.schema}` : undefined;
    const pool = new pg.Pool({
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.user,
      password: config.password,
      ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
      max: 8,
      options: searchPath,
    });
    return new PostgresConnection(pool, pool);
  },

  async provision(config: PostgresConfig): Promise<void> {
    const pg = await loadPg();
    if (!pg) throw new DatabaseError('Driver postgres indisponivel: instale o pacote pg.');
    const admin = new pg.Pool({
      host: config.host,
      port: config.port,
      database: 'postgres',
      user: config.user,
      password: config.password,
      ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
    });
    try {
      const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [config.database]);
      if (exists.rows.length === 0) {
        const safeName = config.database.replace(/"/g, '""');
        await admin.query(`CREATE DATABASE "${safeName}"`);
      }
    } finally {
      await admin.end();
    }
  },
};
