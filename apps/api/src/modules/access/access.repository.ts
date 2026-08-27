import { LEVEL_LABEL, type AccessLevel } from '../../core/access/levels.js';
import { createQueryBuilder } from '../../core/db/query.js';
import type { DatabaseConnection } from '../../core/db/types.js';
import { camelize } from '../../core/http/dto.js';
import { asBoolean, asNumber } from '../../core/model/entity.js';
import { repository } from '../../core/model/repository.js';
import { auditLog, roles, users, type TenantDatabase } from '../../db/tenant/entities.js';
import type { AuditEntryDto, GrantDto, RoleDto, UserDto } from './access.dto.js';

/**
 * Leitura do modelo de acesso.
 *
 * CRUD simples vai pelo `Repository`; as consultas que juntam concessao, role
 * e escopo vao pelo Kysely - sao exatamente o tipo de join que o repositorio
 * generico nao deve tentar cobrir.
 */

export async function listRoles(db: DatabaseConnection): Promise<RoleDto[]> {
  const qb = createQueryBuilder<TenantDatabase>(db);

  const rows = await qb
    .selectFrom('roles as r')
    .leftJoin('role_permissions as rp', 'rp.role_id', 'r.id')
    .select((eb) => [
      'r.id',
      'r.slug',
      'r.name',
      'r.description',
      'r.max_level',
      'r.is_system',
      'rp.permission',
      eb
        .selectFrom('user_grants as g')
        .select((inner) => inner.fn.countAll().as('total'))
        .whereRef('g.role_id', '=', 'r.id')
        .as('grant_count'),
    ])
    .orderBy('r.name')
    .execute();

  const byRole = new Map<string, RoleDto & { permissions: string[] }>();
  for (const row of rows) {
    let role = byRole.get(row.id);
    if (!role) {
      role = {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        maxLevel: row.max_level as AccessLevel,
        maxLevelLabel: LEVEL_LABEL[row.max_level as AccessLevel],
        isSystem: asBoolean(row.is_system),
        permissions: [],
        grantCount: asNumber(row.grant_count),
      };
      byRole.set(row.id, role);
    }
    if (row.permission) role.permissions.push(row.permission);
  }

  for (const role of byRole.values()) role.permissions.sort();
  return [...byRole.values()];
}

export async function findRole(db: DatabaseConnection, id: string): Promise<RoleDto | null> {
  return (await listRoles(db)).find((role) => role.id === id) ?? null;
}

export async function findRoleBySlug(db: DatabaseConnection, slug: string): Promise<RoleDto | null> {
  return (await listRoles(db)).find((role) => role.slug === slug) ?? null;
}

/**
 * Concessoes com o nome do escopo resolvido.
 *
 * O escopo aponta para `accounts` ou `companies` conforme o nivel, entao os
 * dois joins sao opcionais e o COALESCE escolhe o que existir.
 */
export async function listGrants(db: DatabaseConnection, userId?: string): Promise<GrantDto[]> {
  const qb = createQueryBuilder<TenantDatabase>(db);

  let query = qb
    .selectFrom('user_grants as g')
    .innerJoin('roles as r', 'r.id', 'g.role_id')
    .leftJoin('companies as c', 'c.id', 'g.scope_id')
    .leftJoin('accounts as a', 'a.id', 'g.scope_id')
    .select((eb) => [
      'g.id',
      'g.user_id',
      'g.role_id',
      'g.level',
      'g.scope_id',
      'g.expires_at',
      'g.created_at',
      'r.name as role_name',
      'r.slug as role_slug',
      eb.fn.coalesce('c.name', 'a.name').as('scope_name'),
    ])
    .orderBy('g.created_at desc');

  if (userId) query = query.where('g.user_id', '=', userId);

  const rows = await query.execute();

  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    roleId: row.role_id,
    roleName: row.role_name,
    roleSlug: row.role_slug,
    level: row.level as AccessLevel,
    levelLabel: LEVEL_LABEL[row.level as AccessLevel],
    scopeId: row.scope_id,
    scopeName: (row.scope_name as string | null) ?? null,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  }));
}

export async function findGrant(db: DatabaseConnection, id: string): Promise<GrantDto | null> {
  const rows = await listGrants(db);
  return rows.find((grant) => grant.id === id) ?? null;
}

export async function listUsers(db: DatabaseConnection, search?: string): Promise<UserDto[]> {
  const models = await repository(db, users).findMany(
    search ? { name: { like: `%${search}%` } } : undefined,
    { orderBy: ['name'] },
  );

  const grants = await listGrants(db);
  const byUser = new Map<string, GrantDto[]>();
  for (const grant of grants) {
    const list = byUser.get(grant.userId) ?? [];
    list.push(grant);
    byUser.set(grant.userId, list);
  }

  return models.map((model) => ({
    id: model.id,
    email: model.email,
    name: model.name,
    status: model.status,
    lastLoginAt: model.last_login_at,
    createdAt: model.created_at,
    grants: byUser.get(model.id) ?? [],
  }));
}

export async function findUser(db: DatabaseConnection, id: string): Promise<UserDto | null> {
  const model = await repository(db, users).findById(id);
  if (!model) return null;
  return {
    id: model.id,
    email: model.email,
    name: model.name,
    status: model.status,
    lastLoginAt: model.last_login_at,
    createdAt: model.created_at,
    grants: await listGrants(db, id),
  };
}

export async function listAudit(
  db: DatabaseConnection,
  filter: { actorId?: string; outcome?: string; limit?: number } = {},
): Promise<AuditEntryDto[]> {
  const entries = await repository(db, auditLog).findMany(
    {
      ...(filter.actorId ? { actor_id: filter.actorId } : {}),
      ...(filter.outcome ? { outcome: filter.outcome as 'allowed' | 'denied' } : {}),
    },
    { orderBy: [{ column: 'created_at', direction: 'desc' }], limit: Math.min(filter.limit ?? 100, 500) },
  );
  return entries.map((entry) => camelize(entry) as unknown as AuditEntryDto);
}

/** Nome legivel de um escopo, para a UI e para as mensagens de erro. */
export async function describeScope(
  db: DatabaseConnection,
  level: AccessLevel,
  scopeId: string | null,
): Promise<string | null> {
  if (!scopeId || level === 'tenant' || level === 'platform') return null;
  const qb = createQueryBuilder<TenantDatabase>(db);
  const row =
    level === 'account'
      ? await qb.selectFrom('accounts').select('name').where('id', '=', scopeId).executeTakeFirst()
      : await qb.selectFrom('companies').select('name').where('id', '=', scopeId).executeTakeFirst();
  return row?.name ?? null;
}

/** Roles do tenant indexadas por slug - usado pelo seed e por validacoes. */
export async function roleIdsBySlug(db: DatabaseConnection): Promise<Map<string, string>> {
  const models = await repository(db, roles).findMany();
  return new Map(models.map((role) => [role.slug, role.id]));
}
