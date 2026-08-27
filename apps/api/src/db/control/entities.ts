import { col } from '../../core/model/column.js';
import { defineEntity, type Model } from '../../core/model/entity.js';
import { newId } from '../../core/security/crypto.js';
import { TENANT_STATUSES } from '../../core/tenancy/types.js';

const now = () => new Date().toISOString();

/**
 * Entidades do banco de CONTROLE - o "db principal que gere os outros tenants".
 * Aqui moram os tenants, onde fica o banco de cada um, os operadores da
 * plataforma, a cobranca, os bloqueios e os avisos exibidos no painel.
 */

export const tenants = defineEntity({
  table: 'tenants',
  description: 'Um cliente da plataforma. O slug e o subdominio de acesso.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    slug: col.string(63).uniqueKey(),
    name: col.string(180),
    status: col.enum(TENANT_STATUSES).default("'trial'", 'trial'),
    plan: col.string(40).default("'starter'", 'starter'),
    trial_ends_at: col.timestamp().nullish(),
    blocked_reason: col.string(400).nullish(),
    metadata: col.json().nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['status'] }],
});

export const tenantDatasources = defineEntity({
  table: 'tenant_datasources',
  description: 'Onde fica o banco de um tenant. Campos sensiveis vao cifrados em AES-256-GCM.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    tenant_id: col.uuid().references('tenants', 'id', 'cascade'),
    label: col.string(120).default("'Primario'", 'Primario'),
    driver: col.string(40),
    config: col.json(),
    is_primary: col.boolean().default('0', false),
    last_check_status: col.enum(['ok', 'error'] as const).nullish(),
    last_check_at: col.timestamp().nullish(),
    last_check_error: col.string(500).nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['tenant_id'] }],
});

export const platformUsers = defineEntity({
  table: 'platform_users',
  description: 'Operadores do produto. Atuam sempre no nivel plataforma.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    email: col.string(180).uniqueKey(),
    name: col.string(180),
    password_hash: col.string(255),
    status: col.enum(['active', 'inactive'] as const).default("'active'", 'active'),
    last_login_at: col.timestamp().nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
});

export const platformRoles = defineEntity({
  table: 'platform_roles',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    slug: col.string(60).uniqueKey(),
    name: col.string(120),
    description: col.string(300).nullish(),
    is_system: col.boolean().default('0', false),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
});

export const platformRolePermissions = defineEntity({
  table: 'platform_role_permissions',
  columns: {
    role_id: col.uuid().references('platform_roles', 'id', 'cascade'),
    permission: col.string(120),
  },
  primaryKey: ['role_id', 'permission'],
});

export const platformUserRoles = defineEntity({
  table: 'platform_user_roles',
  columns: {
    user_id: col.uuid().references('platform_users', 'id', 'cascade'),
    role_id: col.uuid().references('platform_roles', 'id', 'cascade'),
    created_at: col.timestamp().fill(now),
  },
  primaryKey: ['user_id', 'role_id'],
});

export const platformSessions = defineEntity({
  table: 'platform_sessions',
  description: 'Refresh tokens dos operadores, guardados apenas como hash.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    user_id: col.uuid().references('platform_users', 'id', 'cascade'),
    refresh_token_hash: col.string(128).uniqueKey(),
    expires_at: col.timestamp(),
    revoked_at: col.timestamp().nullish(),
    user_agent: col.string(300).nullish(),
    ip: col.string(60).nullish(),
    created_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['user_id'] }],
});

export const tenantInvoices = defineEntity({
  table: 'tenant_invoices',
  description: 'Cobranca do tenant. Fatura vencida alimenta a regua que suspende o acesso.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    tenant_id: col.uuid().references('tenants', 'id', 'cascade'),
    reference: col.string(30),
    amount: col.decimal(14, 2),
    currency: col.string(3).default("'BRL'", 'BRL'),
    status: col.enum(['open', 'paid', 'overdue', 'void'] as const).default("'open'", 'open'),
    due_date: col.timestamp(),
    paid_at: col.timestamp().nullish(),
    notes: col.string(400).nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  uniques: [['tenant_id', 'reference']],
  indexes: [{ columns: ['status', 'due_date'] }],
});

export const tenantAnnouncements = defineEntity({
  table: 'tenant_announcements',
  description: 'Avisos exibidos no painel do cliente. tenant_id nulo = aviso global.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    tenant_id: col.uuid().references('tenants', 'id', 'cascade').nullish(),
    title: col.string(200),
    body: col.text(),
    severity: col.enum(['info', 'warning', 'critical'] as const).default("'info'", 'info'),
    dismissible: col.boolean().default('1', true),
    starts_at: col.timestamp().fill(now),
    ends_at: col.timestamp().nullish(),
    created_by: col.uuid().references('platform_users', 'id', 'set null').nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['tenant_id', 'starts_at'] }],
});

export const tenantEvents = defineEntity({
  table: 'tenant_events',
  description: 'Historico do que a plataforma fez com cada tenant.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    tenant_id: col.uuid().references('tenants', 'id', 'cascade').nullish(),
    type: col.string(60),
    actor_email: col.string(180).nullish(),
    summary: col.string(300),
    payload: col.json().nullish(),
    created_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['tenant_id', 'created_at'] }],
});

/** Ordem de criacao: as chaves estrangeiras dependem dela. */
export const controlEntities = [
  tenants,
  tenantDatasources,
  platformUsers,
  platformRoles,
  platformRolePermissions,
  platformUserRoles,
  platformSessions,
  tenantInvoices,
  tenantAnnouncements,
  tenantEvents,
];

/** Interface do banco de controle para o Kysely - derivada das mesmas entidades. */
export interface ControlDatabase {
  tenants: Model<typeof tenants>;
  tenant_datasources: Model<typeof tenantDatasources>;
  platform_users: Model<typeof platformUsers>;
  platform_roles: Model<typeof platformRoles>;
  platform_role_permissions: Model<typeof platformRolePermissions>;
  platform_user_roles: Model<typeof platformUserRoles>;
  platform_sessions: Model<typeof platformSessions>;
  tenant_invoices: Model<typeof tenantInvoices>;
  tenant_announcements: Model<typeof tenantAnnouncements>;
  tenant_events: Model<typeof tenantEvents>;
  schema_migrations: { id: string; description: string; applied_at: string };
}
