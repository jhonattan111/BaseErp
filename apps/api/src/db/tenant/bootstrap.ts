import type { AccessLevel } from '../../core/access/levels.js';
import type { DatabaseConnection } from '../../core/db/types.js';
import { hashPassword, newId } from '../../core/security/crypto.js';

export interface SystemRoleTemplate {
  slug: string;
  name: string;
  description: string;
  maxLevel: AccessLevel;
  permissions: string[];
}

/**
 * Roles de sistema criadas junto com o tenant.
 *
 * Repare no uso dos curingas e da negacao: sao eles que deixam o catalogo
 * crescer sem obrigar a reescrever as roles a cada modulo novo.
 */
export const SYSTEM_ROLES: SystemRoleTemplate[] = [
  {
    slug: 'tenant-admin',
    name: 'Administrador do tenant',
    description: 'Alcanca todas as contas e empresas. Gerencia usuarios, roles e concessoes.',
    maxLevel: 'tenant',
    permissions: ['*'],
  },
  {
    slug: 'account-manager',
    name: 'Gestor de conta',
    description: 'Administra as empresas de uma conta e quem tem acesso a elas.',
    maxLevel: 'account',
    permissions: [
      // Administra as empresas da conta, mas nao cria contas: isso e do tenant.
      'org.companies.*',
      'org.accounts.view',
      'access.users.*',
      'access.grants.*',
      'access.roles.*',
      'access.matrix',
      // Sem 'access.audit': a trilha do tenant inteiro e do administrador.
      'finance.*',
    ],
  },
  {
    slug: 'company-manager',
    name: 'Gestor da empresa',
    description: 'Opera uma empresa por completo, inclusive baixas no financeiro.',
    maxLevel: 'company',
    permissions: [
      'org.companies.view',
      'org.accounts.view',
      'finance.*',
    ],
  },
  {
    slug: 'finance-analyst',
    name: 'Analista financeiro',
    description: 'Lanca e edita o financeiro, mas nao da baixa nem exclui.',
    maxLevel: 'company',
    permissions: [
      'org.companies.view',
      'finance.view',
      'finance.create',
      'finance.update',
      'finance.export',
      '!finance.delete',
      '!finance.settle',
    ],
  },
  {
    slug: 'viewer',
    name: 'Consulta',
    description: 'Somente leitura no escopo concedido.',
    maxLevel: 'company',
    permissions: [
      'org.companies.view',
      'org.accounts.view',
      'finance.view',
    ],
  },
];

export async function seedSystemRoles(db: DatabaseConnection): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const now = new Date().toISOString();

  for (const template of SYSTEM_ROLES) {
    const existing = await db.queryOne<{ id: string }>('SELECT id FROM roles WHERE slug = ?', [template.slug]);
    if (existing) {
      ids.set(template.slug, existing.id);
      continue;
    }

    const id = newId();
    await db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO roles (id, slug, name, description, max_level, is_system, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, template.slug, template.name, template.description, template.maxLevel, now, now],
      );
      for (const permission of template.permissions) {
        await tx.execute('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)', [id, permission]);
      }
    });
    ids.set(template.slug, id);
  }

  return ids;
}

export interface BootstrapTenantInput {
  admin: { name: string; email: string; password: string };
  account?: { name: string };
  company?: { name: string };
}

export interface BootstrapTenantResult {
  adminUserId: string;
  accountId: string | null;
  companyId: string | null;
  roleIds: Map<string, string>;
}

/**
 * Popula um banco de tenant recem-migrado: roles de sistema, o primeiro
 * administrador e, opcionalmente, a primeira conta/empresa.
 */
export async function bootstrapTenant(
  db: DatabaseConnection,
  input: BootstrapTenantInput,
): Promise<BootstrapTenantResult> {
  const roleIds = await seedSystemRoles(db);
  const now = new Date().toISOString();

  const userId = newId();
  await db.execute(
    `INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`,
    [userId, input.admin.email.toLowerCase(), input.admin.name, await hashPassword(input.admin.password), now, now],
  );

  await db.execute(
    `INSERT INTO user_grants (id, user_id, role_id, level, scope_id, expires_at, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'tenant', NULL, NULL, NULL, ?, ?)`,
    [newId(), userId, roleIds.get('tenant-admin')!, now, now],
  );

  let accountId: string | null = null;
  let companyId: string | null = null;

  if (input.account) {
    accountId = newId();
    await db.execute(
      `INSERT INTO accounts (id, name, legal_name, document, status, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, 'active', ?, ?)`,
      [accountId, input.account.name, now, now],
    );

    if (input.company) {
      companyId = newId();
      await db.execute(
        `INSERT INTO companies (id, account_id, name, legal_name, document, status, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, 'active', ?, ?)`,
        [companyId, accountId, input.company.name, now, now],
      );
    }
  }

  return { adminUserId: userId, accountId, companyId, roleIds };
}
