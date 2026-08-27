import type { Dialect } from '../db/types.js';
import type { AnyEntity, Columns, Entity } from './entity.js';

/**
 * Renderiza o DDL de uma entidade para o dialeto alvo.
 *
 * As migrations nao descrevem tabelas: elas apontam para entidades. O que
 * garante que o banco e o modelo contam a mesma historia.
 */

export type Statement = string;

function columnClause(dialect: Dialect, name: string, column: Columns[string], singlePk: boolean): string {
  const q = (id: string) => dialect.quoteIdent(id);
  const parts: string[] = [
    q(name),
    dialect.columnType(column.kind, {
      length: column.length,
      precision: column.precision,
      scale: column.scale,
    }),
  ];

  if (column.primary && singlePk) parts.push('PRIMARY KEY');
  if (!column.nullable && !column.primary) parts.push('NOT NULL');
  if (column.unique) parts.push('UNIQUE');
  if (column.defaultSql !== undefined) parts.push(`DEFAULT ${column.defaultSql}`);

  if (column.enumValues && column.enumValues.length > 0) {
    const values = column.enumValues.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ');
    parts.push(`CHECK (${q(name)} IN (${values}))`);
  }
  // Postgres tem BOOLEAN nativo; nos demais o CHECK preserva a semantica de 0/1.
  if (column.kind === 'boolean' && dialect.name !== 'postgres') {
    parts.push(`CHECK (${q(name)} IN (0, 1))`);
  }
  if (column.check) parts.push(`CHECK (${column.check})`);

  if (column.foreignKey) {
    const fk = column.foreignKey;
    parts.push(
      `REFERENCES ${q(fk.table)}(${q(fk.column)}) ON DELETE ${fk.onDelete.toUpperCase()}`,
    );
  }

  return parts.join(' ');
}

export function renderCreateTable<C extends Columns>(entity: Entity<C>, dialect: Dialect): Statement {
  const q = (id: string) => dialect.quoteIdent(id);
  const compositePk = entity.primaryKey ?? [];
  const singlePk = compositePk.length === 0;

  const lines = entity.columnNames.map((name) =>
    columnClause(dialect, name, entity.columns[name]!, singlePk),
  );

  if (compositePk.length > 0) {
    lines.push(`PRIMARY KEY (${compositePk.map(q).join(', ')})`);
  }
  for (const unique of entity.uniques ?? []) {
    lines.push(`UNIQUE (${unique.map(q).join(', ')})`);
  }

  return `CREATE TABLE ${q(entity.table)} (\n  ${lines.join(',\n  ')}\n)`;
}

export function renderIndexes<C extends Columns>(entity: Entity<C>, dialect: Dialect): Statement[] {
  const q = (id: string) => dialect.quoteIdent(id);
  return (entity.indexes ?? []).map((index) => {
    const name = index.name ?? `idx_${entity.table}_${index.columns.join('_')}`;
    const unique = index.unique ? 'UNIQUE ' : '';
    return `CREATE ${unique}INDEX ${q(name)} ON ${q(entity.table)} (${index.columns.map(q).join(', ')})`;
  });
}

export function createEntityStatements<C extends Columns>(entity: Entity<C>, dialect: Dialect): Statement[] {
  return [renderCreateTable(entity, dialect), ...renderIndexes(entity, dialect)];
}

export function dropTableStatement(table: string, dialect: Dialect): Statement {
  return `DROP TABLE IF EXISTS ${dialect.quoteIdent(table)}`;
}

/** Acucar usado dentro das migrations. */
export class DdlBuilder {
  constructor(private readonly dialect: Dialect) {}

  create(...entities: AnyEntity[]): Statement[] {
    return entities.flatMap((entity) => createEntityStatements(entity, this.dialect));
  }

  drop(...tables: string[]): Statement[] {
    return tables.map((table) => dropTableStatement(table, this.dialect));
  }

  addColumn<C extends Columns>(entity: Entity<C>, column: keyof C & string): Statement {
    const spec = entity.columns[column]!;
    return `ALTER TABLE ${this.dialect.quoteIdent(entity.table)} ADD COLUMN ${columnClause(
      this.dialect,
      column,
      spec,
      false,
    )}`;
  }

  raw(...sql: string[]): Statement[] {
    return sql;
  }
}
