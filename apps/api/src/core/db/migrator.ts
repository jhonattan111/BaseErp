import { DdlBuilder, createEntityStatements, type Statement } from '../model/ddl.js';
import { col } from '../model/column.js';
import { defineEntity } from '../model/entity.js';
import type { DatabaseConnection } from './types.js';

export interface MigrationContext {
  readonly ddl: DdlBuilder;
  readonly connection: DatabaseConnection;
}

export interface Migration {
  /** Ordena a execucao. Convencao: `0001_nome`. */
  readonly id: string;
  readonly description: string;
  up(ctx: MigrationContext): Promise<Statement[]> | Statement[];
}

/** A propria tabela de controle das migrations e uma entidade. */
export const schemaMigrations = defineEntity({
  table: 'schema_migrations',
  description: 'Migrations ja aplicadas neste banco.',
  columns: {
    id: col.string(120).primaryKey(),
    description: col.string(255),
    applied_at: col.timestamp().fill(() => new Date().toISOString()),
  },
});

async function ensureMigrationsTable(connection: DatabaseConnection): Promise<void> {
  const exists = await connection
    .query(`SELECT 1 FROM ${connection.dialect.quoteIdent(schemaMigrations.table)} LIMIT 1`)
    .then(() => true)
    .catch(() => false);
  if (exists) return;

  for (const statement of createEntityStatements(schemaMigrations, connection.dialect)) {
    await connection.script(statement);
  }
}

export interface MigrationReport {
  readonly applied: string[];
  readonly skipped: string[];
}

export async function runMigrations(
  connection: DatabaseConnection,
  migrations: readonly Migration[],
  log: (message: string) => void = () => undefined,
): Promise<MigrationReport> {
  await ensureMigrationsTable(connection);

  const table = connection.dialect.quoteIdent(schemaMigrations.table);
  const rows = await connection.query<{ id: string }>(`SELECT id FROM ${table}`);
  const done = new Set(rows.map((row) => row.id));
  const ordered = [...migrations].sort((a, b) => a.id.localeCompare(b.id));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const migration of ordered) {
    if (done.has(migration.id)) {
      skipped.push(migration.id);
      continue;
    }

    const statements = await migration.up({
      ddl: new DdlBuilder(connection.dialect),
      connection,
    });

    await connection.transaction(async (tx) => {
      for (const statement of statements) {
        await tx.script(statement);
      }
      await tx.execute(`INSERT INTO ${table} (id, description, applied_at) VALUES (?, ?, ?)`, [
        migration.id,
        migration.description,
        new Date().toISOString(),
      ]);
    });

    log(`  + ${migration.id} ${migration.description}`);
    applied.push(migration.id);
  }

  return { applied, skipped };
}
