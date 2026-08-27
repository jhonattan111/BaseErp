/**
 * Contratos da API. Espelham os DTOs do back-end - o modelo do banco
 * (snake_case) para de existir na fronteira.
 */

export type AccessLevel = 'platform' | 'tenant' | 'account' | 'company';

export const LEVEL_LABEL: Record<AccessLevel, string> = {
  platform: 'Plataforma',
  tenant: 'Tenant',
  account: 'Conta',
  company: 'Empresa',
};

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    kind: 'platform' | 'tenant';
    highestLevel: AccessLevel | null;
    highestLevelLabel: string | null;
  };
  tenant: { id: string; slug: string; name: string; status: string; plan: string } | null;
}

export interface GrantSummary {
  id: string;
  level: AccessLevel;
  levelLabel: string;
  scopeId: string | null;
  role: string;
  permissions: string[];
}

export interface Me {
  user: Session['user'];
  tenant: { id: string; slug: string; name: string } | null;
  scope: { tenantId: string | null; accountId: string | null; companyId: string | null };
  highestLevel: AccessLevel | null;
  highestLevelLabel: string | null;
  grants: GrantSummary[];
  permissions: string[];
}

export interface ReachedBy {
  level: AccessLevel;
  levelLabel: string;
  role: string;
}

export interface ContextCompany {
  id: string;
  name: string;
  status: string;
  accountId: string;
  reachedBy: ReachedBy;
}

export interface ContextAccount {
  id: string;
  name: string;
  companies: ContextCompany[];
}

export interface WorkContext {
  accounts: ContextAccount[];
  totalCompanies: number;
  broadestLevel: AccessLevel | null;
  broadestLevelLabel: string | null;
  currentScope: { tenantId: string | null; accountId: string | null; companyId: string | null };
}

/* ---------------- controle de acesso ---------------- */

export interface Role {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  maxLevel: AccessLevel;
  maxLevelLabel: string;
  isSystem: boolean;
  permissions: string[];
  grantCount: number;
}

export interface Grant {
  id: string;
  userId: string;
  roleId: string;
  roleName: string;
  roleSlug: string;
  level: AccessLevel;
  levelLabel: string;
  scopeId: string | null;
  scopeName: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface TenantUser {
  id: string;
  email: string;
  name: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
  grants: Grant[];
}

export interface PermissionEntry {
  permission: string;
  action: string;
  method: string;
  path: string;
  description: string;
  minLevel: string;
  plane: 'control' | 'tenant' | 'any';
}

export interface PermissionCatalog {
  total: number;
  resources: { resource: string; actions: PermissionEntry[] }[];
  wildcards: { pattern: string; meaning: string }[];
}

export interface AccessDecision {
  allowed: boolean;
  permission: string;
  reason?: string;
  message?: string;
  via?: { grantId: string; level: AccessLevel; scopeId: string | null; roleName: string; pattern: string };
  alternatives?: string[];
  nearMisses?: { grantId: string; level: AccessLevel; roleName: string }[];
}

export interface Explanation {
  question: { user: { id: string; name: string; email: string }; permission: string; target: unknown };
  decision: AccessDecision;
  consideredGrants: GrantSummary[];
}

export interface AccessMatrix {
  user: { id: string; name: string };
  companies: { id: string; name: string; accountId: string }[];
  rows: { permission: string; cells: Record<string, boolean> }[];
}

export interface AuditEntry {
  id: string;
  actorEmail: string | null;
  action: string;
  permission: string | null;
  scopeLevel: string | null;
  scopeId: string | null;
  outcome: string;
  ip: string | null;
  createdAt: string;
}

/* ---------------- organizacao ---------------- */

export interface Account {
  id: string;
  name: string;
  legalName: string | null;
  document: string | null;
  status: string;
  companyCount?: number;
}

export interface Company {
  id: string;
  accountId: string;
  accountName?: string;
  name: string;
  legalName: string | null;
  document: string | null;
  city: string | null;
  state: string | null;
  status: string;
}

/* ---------------- financeiro ---------------- */

export interface FinanceEntry {
  id: string;
  companyId: string;
  kind: 'payable' | 'receivable';
  description: string;
  counterparty: string | null;
  amount: number;
  dueDate: string;
  settledAt: string | null;
  status: 'open' | 'settled' | 'canceled';
}

export interface FinanceTotals {
  openPayable: number;
  openReceivable: number;
  balance: number;
  overdueCount: number;
}

export interface FinanceList {
  entries: FinanceEntry[];
  totals: FinanceTotals;
  companyId: string;
  page: number;
  pageSize: number;
  pages: number;
  total: number;
}

export interface CompanyBalance {
  companyId: string;
  companyName: string;
  accountName: string;
  openPayable: number;
  openReceivable: number;
  balance: number;
}

/* ---------------- plataforma ---------------- */

export type TenantStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'canceled';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  plan: string;
  trialEndsAt: string | null;
  blockedReason: string | null;
  createdAt: string;
  host: string;
  overdueInvoices: number;
}

export interface DataSource {
  id: string;
  label: string;
  driver: string;
  config: Record<string, unknown>;
  lastCheckStatus: string | null;
  lastCheckAt: string | null;
  lastCheckError: string | null;
}

export interface TenantEvent {
  id: string;
  type: string;
  actorEmail: string | null;
  summary: string;
  createdAt: string;
}

export interface Invoice {
  id: string;
  tenantId: string;
  tenantSlug?: string;
  tenantName?: string;
  reference: string;
  amount: number;
  currency: string;
  status: 'open' | 'paid' | 'overdue' | 'void';
  dueDate: string;
  paidAt: string | null;
  notes: string | null;
}

export interface Announcement {
  id: string;
  tenantId: string | null;
  tenantSlug?: string | null;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'critical';
  dismissible: boolean;
  startsAt: string;
  endsAt: string | null;
}

export interface Operator {
  id: string;
  email: string;
  name: string;
  status: string;
  lastLoginAt: string | null;
  roles: { id: string; slug: string; name: string }[];
}

export interface DriverInfo {
  name: string;
  displayName: string;
  available: boolean;
  dialect?: string;
  capabilities?: Record<string, boolean>;
  configFields: { key: string; label: string; type: string; required: boolean; placeholder?: string; help?: string }[];
}

export interface Notice {
  announcements: Announcement[];
  tenant: { slug: string; status: string; plan: string; trialEndsAt: string | null };
  billingWarning: { severity: string; title: string; body: string } | null;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
