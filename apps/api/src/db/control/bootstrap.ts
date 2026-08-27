import type { DatabaseConnection } from '../../core/db/types.js';
import { hashPassword, newId } from '../../core/security/crypto.js';

export interface PlatformRoleTemplate {
  slug: string;
  name: string;
  description: string;
  permissions: string[];
}

/**
 * Roles do plano de controle. Todas operam no nivel `platform`, que alcanca
 * todos os tenants - por isso a separacao entre "opera" e "so observa" importa.
 */
export const PLATFORM_ROLES: PlatformRoleTemplate[] = [
  {
    slug: 'platform-owner',
    name: 'Dono da plataforma',
    description: 'Tudo: cria tenants, bloqueia, cobra e gerencia operadores.',
    permissions: ['*'],
  },
  {
    slug: 'platform-operator',
    name: 'Operador',
    description: 'Cria e opera tenants, cobra e publica avisos. Nao mexe em operadores.',
    permissions: ['platform.tenants.*', 'platform.billing.*', 'platform.announcements.*', '!platform.operators.*'],
  },
  {
    slug: 'platform-support',
    name: 'Suporte',
    description: 'Somente leitura, com direito a abrir token de suporte em um tenant.',
    permissions: [
      'platform.tenants.view',
      'platform.tenants.support',
      'platform.billing.view',
      'platform.announcements.view',
    ],
  },
  {
    slug: 'platform-billing',
    name: 'Financeiro da plataforma',
    description: 'Cobranca e bloqueio por inadimplencia.',
    permissions: ['platform.tenants.view', 'platform.billing.*', 'platform.tenants.block'],
  },
];

export async function seedPlatformRoles(control: DatabaseConnection): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const now = new Date().toISOString();

  for (const template of PLATFORM_ROLES) {
    const existing = await control.queryOne<{ id: string }>('SELECT id FROM platform_roles WHERE slug = ?', [
      template.slug,
    ]);
    if (existing) {
      ids.set(template.slug, existing.id);
      continue;
    }

    const id = newId();
    await control.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO platform_roles (id, slug, name, description, is_system, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        [id, template.slug, template.name, template.description, now, now],
      );
      for (const permission of template.permissions) {
        await tx.execute('INSERT INTO platform_role_permissions (role_id, permission) VALUES (?, ?)', [id, permission]);
      }
    });
    ids.set(template.slug, id);
  }

  return ids;
}

export async function createPlatformUser(
  control: DatabaseConnection,
  input: { name: string; email: string; password: string; roleSlugs: string[] },
): Promise<string> {
  const roleIds = await seedPlatformRoles(control);
  const now = new Date().toISOString();
  const email = input.email.toLowerCase();

  const existing = await control.queryOne<{ id: string }>('SELECT id FROM platform_users WHERE email = ?', [email]);
  if (existing) return existing.id;

  const id = newId();
  await control.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO platform_users (id, email, name, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      [id, email, input.name, await hashPassword(input.password), now, now],
    );
    for (const slug of input.roleSlugs) {
      const roleId = roleIds.get(slug);
      if (!roleId) continue;
      await tx.execute('INSERT INTO platform_user_roles (user_id, role_id, created_at) VALUES (?, ?, ?)', [
        id,
        roleId,
        now,
      ]);
    }
  });

  return id;
}
