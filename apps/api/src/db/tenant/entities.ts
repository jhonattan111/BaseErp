import { ACCESS_LEVELS } from '../../core/access/levels.js';
import { col } from '../../core/model/column.js';
import { defineEntity, type Model } from '../../core/model/entity.js';
import { newId } from '../../core/security/crypto.js';

const now = () => new Date().toISOString();

const RECORD_STATUS = ['active', 'inactive', 'archived'] as const;

/**
 * Entidades do banco de TENANT.
 *
 * A hierarquia e conta (grupo economico) -> empresa (CNPJ), e o modelo de
 * acesso e usuario -> concessao (nivel + escopo + role) -> permissoes.
 */

export const accounts = defineEntity({
  table: 'accounts',
  description: 'Grupo economico dentro do tenant. Agrupa varias empresas.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    name: col.string(180),
    legal_name: col.string(220).nullish(),
    document: col.string(30).nullish(),
    status: col.enum(RECORD_STATUS).default("'active'", 'active'),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['status'] }],
});

export const companies = defineEntity({
  table: 'companies',
  description: 'Uma empresa. E o escopo mais granular do modelo de acesso.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    account_id: col.uuid().references('accounts', 'id', 'cascade'),
    name: col.string(180),
    legal_name: col.string(220).nullish(),
    document: col.string(30).nullish(),
    state_registration: col.string(40).nullish(),
    city: col.string(120).nullish(),
    state: col.string(2).nullish(),
    status: col.enum(RECORD_STATUS).default("'active'", 'active'),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['account_id'] }, { columns: ['document'] }],
});

export const users = defineEntity({
  table: 'users',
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

export const roles = defineEntity({
  table: 'roles',
  description: 'Um nome para um conjunto de permissoes.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    slug: col.string(60).uniqueKey(),
    name: col.string(120),
    description: col.string(300).nullish(),
    // Alcance MAXIMO em que a role pode ser concedida. Uma role com
    // max_level 'account' vale em conta ou empresa, nunca no tenant inteiro.
    max_level: col.enum(ACCESS_LEVELS).default("'company'", 'company'),
    is_system: col.boolean().default('0', false),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
});

export const rolePermissions = defineEntity({
  table: 'role_permissions',
  description: 'Aceita finance.view, o curinga finance.* , * e a negacao !finance.delete.',
  columns: {
    role_id: col.uuid().references('roles', 'id', 'cascade'),
    permission: col.string(120),
  },
  primaryKey: ['role_id', 'permission'],
});

export const userGrants = defineEntity({
  table: 'user_grants',
  description: 'A juncao usuario + role + nivel + escopo. Responde "quem pode o que, e ate onde".',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    user_id: col.uuid().references('users', 'id', 'cascade'),
    role_id: col.uuid().references('roles', 'id', 'cascade'),
    level: col.enum(ACCESS_LEVELS),
    /** id da conta ou da empresa. NULL quando level = tenant. */
    scope_id: col.uuid().nullish(),
    expires_at: col.timestamp().nullish(),
    created_by: col.uuid().references('users', 'id', 'set null').nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  uniques: [['user_id', 'role_id', 'level', 'scope_id']],
  indexes: [{ columns: ['user_id'] }, { columns: ['level', 'scope_id'] }],
});

export const sessions = defineEntity({
  table: 'sessions',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    user_id: col.uuid().references('users', 'id', 'cascade'),
    refresh_token_hash: col.string(128).uniqueKey(),
    expires_at: col.timestamp(),
    revoked_at: col.timestamp().nullish(),
    user_agent: col.string(300).nullish(),
    ip: col.string(60).nullish(),
    created_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['user_id'] }],
});

export const auditLog = defineEntity({
  table: 'audit_log',
  description: 'Trilha do que foi tentado e do que foi negado, com escopo e permissao.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    actor_id: col.uuid().nullish(),
    actor_email: col.string(180).nullish(),
    action: col.string(120),
    permission: col.string(120).nullish(),
    scope_level: col.string(20).nullish(),
    scope_id: col.uuid().nullish(),
    outcome: col.enum(['allowed', 'denied'] as const).default("'allowed'", 'allowed'),
    payload: col.json().nullish(),
    ip: col.string(60).nullish(),
    created_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['created_at'] }, { columns: ['actor_id'] }],
});

/* ---------------- modulos de demonstracao ---------------- */

export const financeEntries = defineEntity({
  table: 'finance_entries',
  description: 'Contas a pagar e a receber - o modulo que exercita o catalogo de permissoes.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    company_id: col.uuid().references('companies', 'id', 'cascade'),
    kind: col.enum(['payable', 'receivable'] as const),
    description: col.string(240),
    counterparty: col.string(180).nullish(),
    amount: col.decimal(14, 2),
    due_date: col.timestamp(),
    settled_at: col.timestamp().nullish(),
    status: col.enum(['open', 'settled', 'canceled'] as const).default("'open'", 'open'),
    created_by: col.uuid().references('users', 'id', 'set null').nullish(),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['company_id', 'status'] }, { columns: ['due_date'] }],
});

export const partners = defineEntity({
  table: 'partners',
  description: 'Clientes e fornecedores da empresa.',
  columns: {
    id: col.uuid().primaryKey().fill(newId),
    company_id: col.uuid().references('companies', 'id', 'cascade'),
    name: col.string(180),
    document: col.string(30).nullish(),
    kind: col.enum(['customer', 'supplier', 'both'] as const).default("'customer'", 'customer'),
    email: col.string(180).nullish(),
    phone: col.string(40).nullish(),
    status: col.enum(RECORD_STATUS).default("'active'", 'active'),
    created_at: col.timestamp().fill(now),
    updated_at: col.timestamp().fill(now),
  },
  indexes: [{ columns: ['company_id'] }],
});

/** Ordem de criacao: as chaves estrangeiras dependem dela. */
export const tenantEntities = [
  accounts,
  companies,
  users,
  roles,
  rolePermissions,
  userGrants,
  sessions,
  auditLog,
  financeEntries,
  partners,
];

/** Interface do banco de tenant para o Kysely - derivada das mesmas entidades. */
export interface TenantDatabase {
  accounts: Model<typeof accounts>;
  companies: Model<typeof companies>;
  users: Model<typeof users>;
  roles: Model<typeof roles>;
  role_permissions: Model<typeof rolePermissions>;
  user_grants: Model<typeof userGrants>;
  sessions: Model<typeof sessions>;
  audit_log: Model<typeof auditLog>;
  finance_entries: Model<typeof financeEntries>;
  partners: Model<typeof partners>;
  schema_migrations: { id: string; description: string; applied_at: string };
}

export type Account = Model<typeof accounts>;
export type Company = Model<typeof companies>;
export type User = Model<typeof users>;
export type Role = Model<typeof roles>;
export type UserGrant = Model<typeof userGrants>;
export type FinanceEntry = Model<typeof financeEntries>;
export type Partner = Model<typeof partners>;
export type AuditEntry = Model<typeof auditLog>;
