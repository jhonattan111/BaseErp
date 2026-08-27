import { DEFAULT_PLATFORM_SUBDOMAINS } from '../core/tenancy/host.js';

function str(key: string, fallback?: string): string {
  const value = process.env[key];
  if (value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Variavel de ambiente obrigatoria ausente: ${key}`);
  }
  return value;
}

function int(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value)) throw new Error(`Variavel ${key} deve ser um numero inteiro.`);
  return value;
}

function bool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function list(key: string, fallback: readonly string[]): string[] {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return [...fallback];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const nodeEnv = str('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';

/**
 * Em desenvolvimento os segredos tem valor padrao para o projeto rodar com
 * `npm run dev` sem nenhum setup. Em producao eles sao obrigatorios.
 */
function secret(key: string, devFallback: string): string {
  return isProduction ? str(key) : str(key, devFallback);
}

export interface AppConfig {
  readonly nodeEnv: string;
  readonly isProduction: boolean;
  readonly port: number;
  readonly host: string;
  readonly logLevel: string;

  readonly rootDomain: string;
  readonly platformSubdomains: readonly string[];
  /** Permite `x-tenant-slug` para testar multi-tenancy sem mexer no /etc/hosts. */
  readonly allowTenantHeader: boolean;

  readonly appSecret: string;
  readonly jwtSecret: string;
  readonly accessTokenTtlSeconds: number;
  readonly refreshTokenTtlSeconds: number;

  /** Configuracao do banco principal (plano de controle). */
  readonly controlDatabase: Record<string, unknown>;
  /** Driver e diretorio usados ao provisionar o banco de um tenant novo. */
  readonly tenantProvisioning: {
    readonly driver: string;
    readonly directory: string;
  };

  readonly corsOrigins: readonly string[];
  readonly seedDemoData: boolean;
}

export const config: AppConfig = {
  nodeEnv,
  isProduction,
  port: int('PORT', 3333),
  host: str('HOST', '0.0.0.0'),
  logLevel: str('LOG_LEVEL', isProduction ? 'info' : 'debug'),

  rootDomain: str('ROOT_DOMAIN', 'baseerp.com'),
  platformSubdomains: list('PLATFORM_SUBDOMAINS', DEFAULT_PLATFORM_SUBDOMAINS),
  allowTenantHeader: bool('ALLOW_TENANT_HEADER', !isProduction),

  appSecret: secret('APP_SECRET', 'dev-app-secret-troque-em-producao'),
  jwtSecret: secret('JWT_SECRET', 'dev-jwt-secret-troque-em-producao'),
  accessTokenTtlSeconds: int('ACCESS_TOKEN_TTL', 60 * 30),
  refreshTokenTtlSeconds: int('REFRESH_TOKEN_TTL', 60 * 60 * 24 * 14),

  controlDatabase: {
    driver: str('CONTROL_DB_DRIVER', 'sqlite'),
    file: str('CONTROL_DB_FILE', './data/control.db'),
    host: process.env.CONTROL_DB_HOST,
    port: process.env.CONTROL_DB_PORT,
    database: process.env.CONTROL_DB_NAME,
    user: process.env.CONTROL_DB_USER,
    password: process.env.CONTROL_DB_PASSWORD,
  },
  tenantProvisioning: {
    driver: str('TENANT_DB_DRIVER', 'sqlite'),
    directory: str('TENANT_DB_DIR', './data/tenants'),
  },

  corsOrigins: list('CORS_ORIGINS', ['http://localhost:4200']),
  seedDemoData: bool('SEED_DEMO_DATA', !isProduction),
};
