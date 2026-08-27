import { DatabaseSync } from 'node:sqlite';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { sqliteDialect } from '../dialect.js';
import {
  DatabaseError,
  type DataSourceConfig,
  type DatabaseConnection,
  type DatabaseDriver,
  type ExecuteResult,
  type SqlValue,
} from '../types.js';

export interface SqliteConfig extends DataSourceConfig {
  driver: 'sqlite';
  /** Caminho do arquivo ou `:memory:`. */
  file: string;
}

/**
 * Fila serial: `node:sqlite` é síncrono e uma conexão só aguenta uma
 * transação por vez. Encadear as transações mantém o contrato assíncrono
 * do `DatabaseConnection` sem corromper o estado.
 */
class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

class SqliteConnection implements DatabaseConnection {
  readonly driver = 'sqlite';
  readonly dialect = sqliteDialect;

  constructor(
    private readonly db: DatabaseSync,
    readonly inTransaction = false,
    private readonly queue = new SerialQueue(),
  ) {}

  private prepare(sql: string) {
    try {
      return this.db.prepare(sql);
    } catch (error) {
      throw new DatabaseError(`SQLite: falha ao preparar comando`, error, sql);
    }
  }

  private bind(params: readonly SqlValue[]): SqlValue[] {
    return params.map((p) => this.dialect.encode(p));
  }

  async query<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    const stmt = this.prepare(sql);
    try {
      const rows = stmt.all(...(this.bind(params) as never[]));
      return rows.map((row) => ({ ...row }) as T);
    } catch (error) {
      throw new DatabaseError('SQLite: falha ao consultar', error, sql);
    }
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: readonly SqlValue[] = []): Promise<ExecuteResult> {
    const stmt = this.prepare(sql);
    try {
      const result = stmt.run(...(this.bind(params) as never[]));
      return {
        changes: Number(result.changes ?? 0),
        lastInsertId: result.lastInsertRowid == null ? null : Number(result.lastInsertRowid),
      };
    } catch (error) {
      throw new DatabaseError('SQLite: falha ao executar', error, sql);
    }
  }

  async script(sql: string): Promise<void> {
    try {
      this.db.exec(sql);
    } catch (error) {
      throw new DatabaseError('SQLite: falha ao executar script', error, sql);
    }
  }

  async transaction<T>(fn: (tx: DatabaseConnection) => Promise<T>): Promise<T> {
    if (this.inTransaction) {
      // Transação aninhada vira savepoint para preservar a semântica de rollback parcial.
      const name = `sp_${Math.random().toString(36).slice(2, 10)}`;
      this.db.exec(`SAVEPOINT ${name}`);
      try {
        const result = await fn(this);
        this.db.exec(`RELEASE ${name}`);
        return result;
      } catch (error) {
        this.db.exec(`ROLLBACK TO ${name}`);
        this.db.exec(`RELEASE ${name}`);
        throw error;
      }
    }

    return this.queue.run(async () => {
      const tx = new SqliteConnection(this.db, true, this.queue);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(tx);
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          /* já desfeita */
        }
        throw error;
      }
    });
  }

  async ping(): Promise<void> {
    this.db.prepare('SELECT 1').get();
  }

  async close(): Promise<void> {
    if (this.inTransaction) return;
    this.db.close();
  }
}

function resolveFile(file: string): string {
  return file === ':memory:' ? file : resolve(process.cwd(), file);
}

export const sqliteDriver: DatabaseDriver<SqliteConfig> = {
  name: 'sqlite',
  displayName: 'SQLite (node:sqlite)',
  dialect: sqliteDialect,
  capabilities: {
    canProvision: true,
    supportsSchemas: false,
    supportsJsonType: false,
    supportsConcurrentWriters: false,
  },
  configFields: [
    {
      key: 'file',
      label: 'Arquivo do banco',
      type: 'string',
      required: true,
      placeholder: './data/tenants/acme.db',
      help: 'Use :memory: para um banco efêmero de demonstração.',
    },
  ],

  async isAvailable() {
    return true; // embutido no Node 22.5+
  },

  parseConfig(raw: Record<string, unknown>): SqliteConfig {
    const file = raw.file;
    if (typeof file !== 'string' || file.trim() === '') {
      throw new DatabaseError('SQLite: configuração exige o campo "file".');
    }
    return { driver: 'sqlite', file: file.trim() };
  },

  redactConfig(config: SqliteConfig) {
    return { driver: config.driver, file: config.file };
  },

  async connect(config: SqliteConfig): Promise<DatabaseConnection> {
    const file = resolveFile(config.file);
    if (file !== ':memory:') await mkdir(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA busy_timeout = 5000');
    return new SqliteConnection(db);
  },

  async provision(config: SqliteConfig): Promise<void> {
    const connection = await this.connect(config);
    await connection.close();
  },

  async deprovision(config: SqliteConfig): Promise<void> {
    const file = resolveFile(config.file);
    if (file === ':memory:') return;
    await rm(file, { force: true });
    await rm(`${file}-wal`, { force: true });
    await rm(`${file}-shm`, { force: true });
  },
};
