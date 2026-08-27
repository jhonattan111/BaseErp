import type { ColumnSpec, TypeOf } from './column.js';

export type Columns = Record<string, ColumnSpec<unknown, boolean>>;

export interface IndexSpec {
  readonly columns: readonly string[];
  readonly unique?: boolean;
  readonly name?: string;
}

export interface EntitySpec<C extends Columns> {
  readonly table: string;
  readonly columns: C;
  /** Chave primaria composta. Para chave simples use `.primaryKey()` na coluna. */
  readonly primaryKey?: readonly (keyof C & string)[];
  readonly uniques?: readonly (readonly (keyof C & string)[])[];
  readonly indexes?: readonly { columns: readonly (keyof C & string)[]; unique?: boolean; name?: string }[];
  /** Documenta o proposito da tabela - aparece na rota de metadados. */
  readonly description?: string;
}

/**
 * A entidade pronta. Os nomes de coluna aparecem soltos (`string`) de
 * proposito: `keyof C` tornaria o tipo contravariante e nenhuma entidade
 * concreta caberia em uma assinatura generica.
 */
export interface Entity<C extends Columns> {
  readonly table: string;
  readonly columns: C;
  readonly description?: string;
  readonly primaryKey?: readonly string[];
  readonly uniques?: readonly (readonly string[])[];
  readonly indexes?: readonly IndexSpec[];
  readonly columnNames: readonly string[];
  readonly idColumn: string | null;
  /** Converte a linha crua do driver para o modelo tipado. */
  hydrate(row: Record<string, unknown>): Model<Entity<C>>;
  /** Converte o modelo (ou um insert parcial) para valores aceitos pelo driver. */
  dehydrate(values: Record<string, unknown>): Record<string, unknown>;
  /** Aplica os valores automaticos (id, created_at...) de um insert. */
  applyDefaults(values: Record<string, unknown>): Record<string, unknown>;
}

/** O modelo: um espelho fiel da linha do banco. */
export type Model<E> = E extends Entity<infer C> ? { [K in keyof C]: TypeOf<C[K]> } : never;

type OptionalKeys<C extends Columns> = {
  [K in keyof C]: C[K] extends ColumnSpec<unknown, true> ? K : never;
}[keyof C];

/** O que e obrigatorio ao inserir: tudo que nao tem default, fill ou NULL. */
export type Insert<E> = E extends Entity<infer C>
  ? { [K in Exclude<keyof C, OptionalKeys<C>>]: TypeOf<C[K]> } & {
      [K in OptionalKeys<C>]?: TypeOf<C[K]>;
    }
  : never;

export type Update<E> = Partial<Model<E>>;

function decodeValue(spec: ColumnSpec, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (spec.kind) {
    case 'boolean':
      return value === true || value === 1 || value === '1' || value === 'true';
    case 'json':
      if (typeof value === 'string') {
        try {
          return JSON.parse(value);
        } catch {
          return null;
        }
      }
      return value;
    case 'integer':
    case 'bigint':
    case 'decimal':
      return typeof value === 'number' ? value : Number(value);
    default:
      return value;
  }
}

function encodeValue(spec: ColumnSpec, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  switch (spec.kind) {
    case 'boolean':
      return value ? 1 : 0;
    case 'json':
      return typeof value === 'string' ? value : JSON.stringify(value);
    case 'timestamp':
      return value instanceof Date ? value.toISOString() : value;
    default:
      return value;
  }
}

/**
 * Declara uma entidade.
 *
 * A entidade e o unico lugar onde a forma da tabela e escrita. As migrations
 * leem daqui (`core/model/ddl.ts`), o repositorio le daqui e os tipos do
 * Kysely saem daqui. Alterar uma coluna e uma alteracao so.
 */
export function defineEntity<C extends Columns>(spec: EntitySpec<C>): Entity<C> {
  const columnNames = Object.keys(spec.columns);
  const idColumn =
    columnNames.find((name) => spec.columns[name]!.primary) ??
    (spec.primaryKey?.length === 1 ? (spec.primaryKey[0] as string) : null) ??
    null;

  return {
    table: spec.table,
    columns: spec.columns,
    description: spec.description,
    primaryKey: spec.primaryKey as readonly string[] | undefined,
    uniques: spec.uniques as readonly (readonly string[])[] | undefined,
    indexes: spec.indexes as readonly IndexSpec[] | undefined,
    columnNames,
    idColumn,

    hydrate(row) {
      const model: Record<string, unknown> = {};
      for (const name of columnNames) {
        model[name] = decodeValue(spec.columns[name]!, row[name]);
      }
      return model as Model<Entity<C>>;
    },

    dehydrate(values) {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(values)) {
        const column = spec.columns[key];
        if (!column) continue;
        out[key] = encodeValue(column, value);
      }
      return out;
    },

    applyDefaults(values) {
      const out: Record<string, unknown> = { ...values };
      for (const name of columnNames) {
        if (out[name] !== undefined) continue;
        const fallback = spec.columns[name]!.defaultValue;
        if (fallback === undefined) continue;
        out[name] = typeof fallback === 'function' ? (fallback as () => unknown)() : fallback;
      }
      return out;
    },
  };
}

/* ------------------------------------------------------------------ *
 * Coercao de valores crus
 *
 * O `Repository` hidrata a linha pela entidade. O query builder, nao: ele
 * devolve o que o driver entregou (no SQLite, boolean vira 0/1 e json vira
 * texto). Use estes helpers nas colunas dessas naturezas vindas de um join.
 * ------------------------------------------------------------------ */

export function asBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function asNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function asJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

/** Entidade sem parametro concreto - use em assinaturas que aceitam qualquer entidade. */
export type AnyEntity = Entity<Columns>;

/** Tipo da linha para o Kysely: mesma forma do modelo. */
export type Row<E> = Model<E>;
