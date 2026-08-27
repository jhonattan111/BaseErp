import {
  LEVEL_LABEL,
  LEVEL_RANK,
  isAccessLevel,
  levelRequiresScope,
  type AccessLevel,
} from '../../core/access/levels.js';
import { matchPermission, parsePattern } from '../../core/access/permission.js';
import type { AnyActionContext } from '../../core/http/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors.js';
import { createQueryBuilder } from '../../core/db/query.js';
import { repository } from '../../core/model/repository.js';
import { companies, accounts, userGrants, users } from '../../db/tenant/entities.js';
import type { TenantDatabase } from '../../db/tenant/entities.js';
import { findRole, listRoles } from './access.repository.js';

/**
 * Validacao de permissoes contra o catalogo derivado do codigo.
 * Curingas e negacoes sao aceitos; nomes inventados, nao.
 */
export function assertKnownPermissions(ctx: AnyActionContext, patterns: readonly string[]): void {
  // Uma role de tenant nao pode sequer citar permissoes do plano de controle:
  // elas nunca seriam exerciveis aqui, e o erro fica mais claro assim do que
  // esbarrando na guarda de delegacao mais adiante.
  const catalog = ctx.request.server.runtime.catalog
    .filter((entry) => entry.plane !== 'control')
    .map((entry) => entry.permission);
  const known = new Set(catalog);
  const unknown: string[] = [];

  for (const raw of patterns) {
    const { value } = parsePattern(raw);
    if (value === '*') continue;
    if (value.endsWith('.*')) {
      const prefix = value.slice(0, -1);
      if (!catalog.some((permission) => permission.startsWith(prefix))) unknown.push(raw);
      continue;
    }
    if (!known.has(value)) unknown.push(raw);
  }

  if (unknown.length > 0) {
    throw badRequest(`Permissoes desconhecidas: ${unknown.join(', ')}.`, { unknown });
  }
}

export function parseLevel(value: unknown): AccessLevel {
  if (!isAccessLevel(value)) {
    throw badRequest(`Nivel invalido: "${String(value)}". Use platform, tenant, account ou company.`);
  }
  return value;
}

/**
 * Guarda contra escalada de privilegio.
 *
 * Tres regras, nesta ordem:
 *   1. quem concede precisa alcancar o escopo alvo;
 *   2. nao se concede um alcance maior que o proprio;
 *   3. nao se concede uma permissao que voce mesmo nao tem naquele escopo.
 *
 * A terceira e a que impede o classico "crio uma role com curinga e me dou ela".
 */
export async function assertCanDelegate(
  ctx: AnyActionContext,
  input: { level: AccessLevel; scopeId: string | null; permissions: readonly string[] },
): Promise<void> {
  const actor = ctx.principal;
  const target = {
    accountId: input.level === 'account' ? input.scopeId : null,
    companyId: input.level === 'company' ? input.scopeId : null,
  };

  const reach = await ctx.explain('access.grants.create', target);
  if (!reach.allowed) {
    throw forbidden(`Voce nao alcanca o escopo alvo para conceder acesso. ${reach.message}`);
  }

  const actorRank = Math.min(...actor.grants.map((grant) => LEVEL_RANK[grant.level]));
  if (LEVEL_RANK[input.level] < actorRank) {
    throw forbidden(
      `Voce so pode conceder acesso no nivel ${LEVEL_LABEL[input.level]} se possuir esse alcance ou maior.`,
    );
  }

  const catalog = ctx.request.server.runtime.catalog
    .filter((entry) => entry.plane !== 'control')
    .map((entry) => entry.permission);
  const missing: string[] = [];

  for (const pattern of input.permissions) {
    const { negated, value } = parsePattern(pattern);
    if (negated) continue; // negar e sempre mais restritivo: pode
    const expanded =
      value === '*' || value.endsWith('.*')
        ? catalog.filter((permission) => matchPermission([value], permission).granted)
        : [value];

    for (const permission of expanded) {
      const decision = await ctx.explain(permission, target);
      if (!decision.allowed) missing.push(permission);
    }
  }

  if (missing.length > 0) {
    throw forbidden('Voce nao pode conceder permissoes que nao possui neste escopo.', {
      missing: [...new Set(missing)].slice(0, 20),
    });
  }
}

/** Confere se o escopo informado existe e combina com o nivel. */
export async function resolveScope(
  ctx: AnyActionContext,
  level: AccessLevel,
  scopeId: string | null | undefined,
): Promise<string | null> {
  if (level === 'platform') {
    throw badRequest('O nivel plataforma nao e concedido dentro de um tenant.');
  }
  if (!levelRequiresScope(level)) {
    if (scopeId) throw badRequest(`O nivel ${LEVEL_LABEL[level]} nao aceita escopo especifico.`);
    return null;
  }
  if (!scopeId) {
    throw badRequest(`O nivel ${LEVEL_LABEL[level]} exige o id da ${level === 'account' ? 'conta' : 'empresa'}.`);
  }

  const entity = level === 'account' ? accounts : companies;
  const found = await repository(ctx.db, entity).findById(scopeId);
  if (!found) throw notFound(`Escopo "${scopeId}" nao existe em ${entity.table}.`);
  return scopeId;
}

export interface CreateGrantInput {
  userId: string;
  roleId: string;
  level: unknown;
  scopeId?: string | null;
  expiresAt?: string | null;
}

export async function createGrant(ctx: AnyActionContext, input: CreateGrantInput): Promise<string> {
  const level = parseLevel(input.level);
  const role = await findRole(ctx.db, input.roleId);
  if (!role) throw notFound('Role nao encontrada.');

  if (LEVEL_RANK[level] < LEVEL_RANK[role.maxLevel]) {
    throw badRequest(
      `A role "${role.name}" vale no maximo ate o nivel ${LEVEL_LABEL[role.maxLevel]} e nao pode ser concedida em ${LEVEL_LABEL[level]}.`,
    );
  }

  if (!(await repository(ctx.db, users).findById(input.userId))) {
    throw notFound('Usuario nao encontrado.');
  }

  const scopeId = await resolveScope(ctx, level, input.scopeId);
  await assertCanDelegate(ctx, { level, scopeId, permissions: role.permissions });

  const grants = repository(ctx.db, userGrants);
  const duplicate = await grants.findOne({
    user_id: input.userId,
    role_id: input.roleId,
    level,
    scope_id: scopeId,
  });
  if (duplicate) throw conflict('Esta concessao ja existe para o usuario.');

  const created = await grants.insert({
    user_id: input.userId,
    role_id: input.roleId,
    level,
    scope_id: scopeId,
    expires_at: input.expiresAt ?? null,
    created_by: ctx.principal.id,
  });

  await ctx.audit('access.grants.create', {
    grantId: created.id,
    userId: input.userId,
    role: role.slug,
    level,
    scopeId,
  });
  return created.id;
}

/**
 * Impede que a ultima concessao de administracao do tenant seja removida -
 * o classico "tranquei todo mundo do lado de fora".
 */
export async function assertNotLastTenantAdmin(ctx: AnyActionContext, grantId: string): Promise<void> {
  const grant = await repository(ctx.db, userGrants).findById(grantId);
  if (!grant || grant.level !== 'tenant') return;

  const isAdminRole = (permissions: readonly string[]) =>
    permissions.some((permission) => permission === '*' || permission.startsWith('access.'));

  const allRoles = await listRoles(ctx.db);
  const role = allRoles.find((candidate) => candidate.id === grant.role_id);
  if (!role || !isAdminRole(role.permissions)) return;

  const adminRoleIds = allRoles.filter((candidate) => isAdminRole(candidate.permissions)).map((r) => r.id);
  const qb = createQueryBuilder<TenantDatabase>(ctx.db);
  const row = await qb
    .selectFrom('user_grants')
    .select((eb) => eb.fn.countAll().as('total'))
    .where('level', '=', 'tenant')
    .where('role_id', 'in', adminRoleIds)
    .executeTakeFirst();

  if (Number(row?.total ?? 0) <= 1) {
    throw conflict('Esta e a ultima concessao de administracao no nivel tenant. Conceda outra antes de remover esta.');
  }
}
