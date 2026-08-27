/**
 * DTOs: a fronteira entre o modelo (fiel ao banco, snake_case) e a API
 * (camelCase, com campos calculados e sem colunas sensiveis).
 *
 * O modelo nunca vaza direto para a resposta. Quem sai daqui e um DTO.
 */

export type SnakeToCamel<S extends string> = S extends `${infer Head}_${infer Tail}`
  ? `${Head}${Capitalize<SnakeToCamel<Tail>>}`
  : S;

export type Camelize<T> = {
  [K in keyof T as K extends string ? SnakeToCamel<K> : K]: T[K];
};

function camelKey(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

/** Converte as chaves de um modelo para camelCase, preservando os tipos. */
export function camelize<T extends Record<string, unknown>>(row: T): Camelize<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) out[camelKey(key)] = value;
  return out as Camelize<T>;
}

export function camelizeAll<T extends Record<string, unknown>>(rows: readonly T[]): Camelize<T>[] {
  return rows.map((row) => camelize(row));
}

/** Remove campos do DTO - use para senhas, hashes e tokens. */
export function omit<T extends Record<string, unknown>, K extends keyof T>(source: T, ...keys: K[]): Omit<T, K> {
  const out = { ...source };
  for (const key of keys) delete out[key];
  return out;
}

/** Mantem apenas os campos listados. */
export function pick<T extends Record<string, unknown>, K extends keyof T>(source: T, ...keys: K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys) out[key] = source[key];
  return out;
}

/** Envelope padrao das listagens. */
export interface ListResponse<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page?: number;
  readonly pageSize?: number;
  readonly pages?: number;
}

export function list<T>(items: readonly T[]): ListResponse<T> {
  return { items, total: items.length };
}
