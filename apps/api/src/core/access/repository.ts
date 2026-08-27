import { createQueryBuilder } from '../db/query.js';
import type { DatabaseConnection } from '../db/types.js';
import { repository } from '../model/repository.js';
import type { ControlDatabase } from '../../db/control/entities.js';
import { platformUsers } from '../../db/control/entities.js';
import type { TenantDatabase } from '../../db/tenant/entities.js';
import { companies, users } from '../../db/tenant/entities.js';
import type { Grant, Principal, ScopeResolver } from './engine.js';
import type { AccessLevel } from './levels.js';

interface GrantRow {
  grant_id: string;
  level: string;
  scope_id: string | null;
  role_id: string;
  role_name: string;
  permission: string | null;
}

/**
 * Uma concessao vira varias linhas por causa do join com as permissoes.
 * Dobrar aqui evita N+1 e mantem o custo em uma consulta so por login.
 */
function foldGrants(rows: readonly GrantRow[]): Grant[] {
  const byGrant = new Map<string, Grant & { permissions: string[] }>();

  for (const row of rows) {
    let grant = byGrant.get(row.grant_id);
    if (!grant) {
      grant = {
        id: row.grant_id,
        level: row.level as AccessLevel,
        scopeId: row.scope_id,
        roleId: row.role_id,
        roleName: row.role_name,
        permissions: [],
      };
      byGrant.set(row.grant_id, grant);
    }
    if (row.permission) grant.permissions.push(row.permission);
  }

  return [...byGrant.values()];
}

export async function loadTenantPrincipal(
  connection: DatabaseConnection,
  userId: string,
  tenantId: string,
): Promise<Principal | null> {
  const user = await repository(connection, users).findById(userId);
  if (!user || user.status !== 'active') return null;

  const qb = createQueryBuilder<TenantDatabase>(connection);
  const rows = await qb
    .selectFrom('user_grants as g')
    .innerJoin('roles as r', 'r.id', 'g.role_id')
    .leftJoin('role_permissions as rp', 'rp.role_id', 'r.id')
    .select([
      'g.id as grant_id',
      'g.level',
      'g.scope_id',
      'r.id as role_id',
      'r.name as role_name',
      'rp.permission',
    ])
    .where('g.user_id', '=', userId)
    .where((eb) =>
      eb.or([eb('g.expires_at', 'is', null), eb('g.expires_at', '>', new Date().toISOString())]),
    )
    .execute();

  return {
    id: user.id,
    kind: 'tenant',
    email: user.email,
    name: user.name,
    tenantId,
    grants: foldGrants(rows as GrantRow[]),
  };
}

export async function loadPlatformPrincipal(
  control: DatabaseConnection,
  userId: string,
): Promise<Principal | null> {
  const user = await repository(control, platformUsers).findById(userId);
  if (!user || user.status !== 'active') return null;

  const qb = createQueryBuilder<ControlDatabase>(control);
  const rows = await qb
    .selectFrom('platform_user_roles as ur')
    .innerJoin('platform_roles as r', 'r.id', 'ur.role_id')
    .leftJoin('platform_role_permissions as rp', 'rp.role_id', 'r.id')
    .select(['ur.role_id as grant_id', 'r.id as role_id', 'r.name as role_name', 'rp.permission'])
    .where('ur.user_id', '=', userId)
    .execute();

  const grants = foldGrants(
    rows.map((row) => ({ ...row, level: 'platform', scope_id: null })) as GrantRow[],
  );

  return {
    id: user.id,
    kind: 'platform',
    email: user.email,
    name: user.name,
    tenantId: null,
    grants,
  };
}

/**
 * Resolve a hierarquia empresa -> conta consultando o banco do tenant.
 * O cache vive por requisicao: a hierarquia nao muda no meio de uma chamada.
 */
export class SqlScopeResolver implements ScopeResolver {
  private readonly cache = new Map<string, string | null>();

  constructor(private readonly connection: DatabaseConnection | null) {}

  async accountOfCompany(companyId: string): Promise<string | null> {
    if (!this.connection) return null;
    if (this.cache.has(companyId)) return this.cache.get(companyId) ?? null;

    const company = await repository(this.connection, companies).findOne({
      id: companyId,
      status: { ne: 'archived' },
    });
    const accountId = company?.account_id ?? null;
    this.cache.set(companyId, accountId);
    return accountId;
  }
}

/** Resolver nulo: usado no plano de controle, onde nao existe hierarquia de empresas. */
export const noopScopeResolver: ScopeResolver = {
  async accountOfCompany() {
    return null;
  },
};
