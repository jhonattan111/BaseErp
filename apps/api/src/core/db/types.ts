/**
 * Contrato mínimo que qualquer banco precisa cumprir para servir o BaseErp.
 *
 * A ideia do showroom: o núcleo nunca fala com um driver concreto. Ele fala com
 * `DatabaseConnection`. Adicionar suporte a um novo banco = implementar
 * `DatabaseDriver` e registrá-lo em `core/db/registry.ts`.
 */

export type SqlValue = string | number | boolean | null | Uint8Array;

export interface ExecuteResult {
  /** Linhas afetadas por INSERT/UPDATE/DELETE. */
  readonly changes: number;
  /** Só faz sentido em tabelas com chave auto-incremento. */
  readonly lastInsertId?: string | number | null;
}

export interface DatabaseConnection {
  readonly driver: string;
  readonly dialect: Dialect;
  /** Verdadeiro quando esta instância é uma transação em andamento. */
  readonly inTransaction: boolean;

  query<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  execute(sql: string, params?: readonly SqlValue[]): Promise<ExecuteResult>;
  /** Executa um script com vários comandos (usado por migrations). */
  script(sql: string): Promise<void>;

  transaction<T>(fn: (tx: DatabaseConnection) => Promise<T>): Promise<T>;

  ping(): Promise<void>;
  close(): Promise<void>;
}

export interface DriverCapabilities {
  /** O driver consegue criar o banco/schema do zero (provisionamento de tenant). */
  readonly canProvision: boolean;
  readonly supportsSchemas: boolean;
  readonly supportsJsonType: boolean;
  readonly supportsConcurrentWriters: boolean;
}

/** Descrição de um campo de configuração — o painel da plataforma renderiza o form a partir disso. */
export interface DriverConfigField {
  readonly key: string;
  readonly label: string;
  readonly type: 'string' | 'number' | 'boolean' | 'secret';
  readonly required: boolean;
  readonly placeholder?: string;
  readonly help?: string;
}

export interface DataSourceConfig {
  readonly driver: string;
  readonly [key: string]: SqlValue | undefined;
}

export interface DatabaseDriver<TConfig extends DataSourceConfig = DataSourceConfig> {
  readonly name: string;
  readonly displayName: string;
  readonly capabilities: DriverCapabilities;
  readonly dialect: Dialect;
  readonly configFields: readonly DriverConfigField[];

  /** O pacote npm do driver está instalado? Permite listar drivers indisponíveis na UI. */
  isAvailable(): Promise<boolean>;
  /** Valida e normaliza a configuração vinda do banco de controle. */
  parseConfig(raw: Record<string, unknown>): TConfig;
  /** Esconde segredos antes de devolver a configuração pela API. */
  redactConfig(config: TConfig): Record<string, unknown>;
  connect(config: TConfig): Promise<DatabaseConnection>;
  /** Cria o banco físico do tenant (quando o driver suporta). */
  provision?(config: TConfig): Promise<void>;
  /** Remove o banco físico do tenant (usado só em ambiente de demonstração). */
  deprovision?(config: TConfig): Promise<void>;
}

/**
 * Diferenças de sintaxe entre bancos ficam concentradas aqui — nunca espalhadas
 * pelos repositórios.
 */
export interface Dialect {
  readonly name: string;
  quoteIdent(identifier: string): string;
  /** `?` no SQLite/MySQL, `$1` no Postgres. */
  placeholder(index: number): string;
  /** Tipo físico para um tipo lógico do schema builder. */
  columnType(type: ColumnType, args: ColumnTypeArgs): string;
  /** Cláusula de chave primária auto-gerada, quando aplicável. */
  autoIncrement(): string;
  /** Converte valores do domínio para o formato aceito pelo driver. */
  encode(value: unknown): SqlValue;
  /** Expressão de "agora" em SQL. */
  now(): string;
  supportsReturning: boolean;
}

export type ColumnType =
  | 'uuid'
  | 'string'
  | 'text'
  | 'integer'
  | 'bigint'
  | 'decimal'
  | 'boolean'
  | 'timestamp'
  | 'json';

export interface ColumnTypeArgs {
  readonly length?: number;
  readonly precision?: number;
  readonly scale?: number;
}

export class DatabaseError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
    readonly sql?: string,
  ) {
    super(message);
    this.name = 'DatabaseError';
  }
}
