import type { ColumnType } from '../db/types.js';

/**
 * Especificacao de coluna, neutra de dialeto.
 *
 * A mesma spec produz tres coisas: o tipo TypeScript do modelo, o DDL da
 * migration e o tipo da linha usado pelo query builder. Como a origem e uma
 * so, schema e modelo nao tem como divergir.
 *
 * As propriedades do modelo usam o nome fisico da coluna (snake_case). Modelo
 * fiel ao banco e proposital: quem traduz para o mundo da API sao os DTOs.
 */

export type ReferentialAction = 'cascade' | 'set null' | 'restrict';

/** `Opt` marca a coluna como opcional no insert (gerada, com default ou anulavel). */
export interface ColumnSpec<T = unknown, Opt extends boolean = boolean> {
  readonly kind: ColumnType;
  readonly length?: number;
  readonly precision?: number;
  readonly scale?: number;
  readonly nullable: boolean;
  readonly primary: boolean;
  readonly unique: boolean;
  readonly defaultSql?: string;
  /** Valor aplicado pelo repositorio quando a propriedade nao vem no insert. */
  readonly defaultValue?: unknown;
  readonly foreignKey?: { table: string; column: string; onDelete: ReferentialAction };
  readonly check?: string;
  readonly enumValues?: readonly string[];
  /** Fantasmas: carregam os tipos ate a inferencia, nunca tem valor em runtime. */
  readonly _type?: T;
  readonly _optional?: Opt;
}

export class Column<T, Opt extends boolean = false> implements ColumnSpec<T, Opt> {
  readonly kind: ColumnType;
  length?: number;
  precision?: number;
  scale?: number;
  nullable = false;
  primary = false;
  unique = false;
  defaultSql?: string;
  defaultValue?: unknown;
  foreignKey?: { table: string; column: string; onDelete: ReferentialAction };
  check?: string;
  enumValues?: readonly string[];
  declare readonly _type?: T;
  declare readonly _optional?: Opt;

  constructor(kind: ColumnType, args: { length?: number; precision?: number; scale?: number } = {}) {
    this.kind = kind;
    this.length = args.length;
    this.precision = args.precision;
    this.scale = args.scale;
  }

  /** Permite NULL. O tipo passa a incluir `null` e a coluna vira opcional no insert. */
  nullish(): Column<T | null, true> {
    this.nullable = true;
    return this as unknown as Column<T | null, true>;
  }

  /** Opcional no insert sem ser anulavel - use quando o banco preenche. */
  optional(): Column<T, true> {
    return this as unknown as Column<T, true>;
  }

  /** DEFAULT no DDL. Torna a coluna opcional no insert. */
  default(sqlLiteral: string, value?: T | (() => T)): Column<T, true> {
    this.defaultSql = sqlLiteral;
    if (value !== undefined) this.defaultValue = value;
    return this as unknown as Column<T, true>;
  }

  /** Preenchido pelo repositorio quando ausente (id, created_at, updated_at). */
  fill(value: T | (() => T)): Column<T, true> {
    this.defaultValue = value;
    return this as unknown as Column<T, true>;
  }

  primaryKey(): this {
    this.primary = true;
    return this;
  }

  uniqueKey(): this {
    this.unique = true;
    return this;
  }

  references(table: string, column = 'id', onDelete: ReferentialAction = 'restrict'): this {
    this.foreignKey = { table, column, onDelete };
    return this;
  }

  checks(expression: string): this {
    this.check = expression;
    return this;
  }
}

export const col = {
  uuid: () => new Column<string>('uuid'),
  string: (length = 255) => new Column<string>('string', { length }),
  text: () => new Column<string>('text'),
  integer: () => new Column<number>('integer'),
  bigint: () => new Column<number>('bigint'),
  decimal: (precision = 18, scale = 2) => new Column<number>('decimal', { precision, scale }),
  boolean: () => new Column<boolean>('boolean'),
  /** Sempre ISO-8601 em UTC: o mesmo texto vale em qualquer banco. */
  timestamp: () => new Column<string>('timestamp'),
  json: <T = Record<string, unknown>>() => new Column<T>('json'),
  /** Texto restrito a um conjunto de valores, com CHECK gerado no DDL. */
  enum: <T extends string>(values: readonly T[], length = 30) => {
    const column = new Column<T>('string', { length });
    column.enumValues = values;
    return column;
  },
};

export type TypeOf<C> = C extends ColumnSpec<infer T, boolean> ? T : never;
export type IsOptional<C> = C extends ColumnSpec<unknown, true> ? true : false;
