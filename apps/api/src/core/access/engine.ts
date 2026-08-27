import { LEVEL_RANK, levelReaches, type AccessLevel } from './levels.js';
import { matchPermission, type Permission, type PermissionPattern } from './permission.js';

/** Uma concessao: "este usuario tem esta role, com este alcance, neste escopo". */
export interface Grant {
  readonly id: string;
  readonly level: AccessLevel;
  /** id da conta ou da empresa. `null` para `platform` e `tenant` (escopo implicito). */
  readonly scopeId: string | null;
  readonly roleId: string;
  readonly roleName: string;
  readonly permissions: readonly PermissionPattern[];
}

/** O alvo da requisicao: em que empresa/conta a acao esta sendo tentada. */
export interface ScopeTarget {
  readonly tenantId: string | null;
  readonly accountId: string | null;
  readonly companyId: string | null;
}

/** O engine nao conhece o banco: pergunta a hierarquia por esta interface. */
export interface ScopeResolver {
  /** A conta dona da empresa, ou null se a empresa nao existe. */
  accountOfCompany(companyId: string): Promise<string | null>;
}

export interface Principal {
  readonly id: string;
  readonly kind: 'platform' | 'tenant';
  readonly email: string;
  readonly name: string;
  readonly tenantId: string | null;
  readonly grants: readonly Grant[];
}

export type DenyReason =
  | 'no_grants'
  | 'out_of_scope'
  | 'permission_denied'
  | 'explicitly_denied'
  | 'unknown_scope';

export interface AllowDecision {
  readonly allowed: true;
  readonly permission: Permission;
  readonly via: {
    readonly grantId: string;
    readonly level: AccessLevel;
    readonly scopeId: string | null;
    readonly roleName: string;
    readonly pattern: PermissionPattern;
  };
  /** Todas as concessoes que tambem autorizariam - util para o explicador. */
  readonly alternatives: readonly string[];
}

export interface DenyDecision {
  readonly allowed: false;
  readonly permission: Permission;
  readonly reason: DenyReason;
  readonly message: string;
  /** Concessoes que alcancam o escopo mas nao tem a permissao. */
  readonly nearMisses: readonly { grantId: string; level: AccessLevel; roleName: string }[];
}

export type AccessDecision = AllowDecision | DenyDecision;

const DENY_MESSAGES: Record<DenyReason, string> = {
  no_grants: 'Usuario sem nenhuma concessao de acesso.',
  out_of_scope: 'Nenhuma concessao do usuario alcanca a empresa/conta solicitada.',
  permission_denied: 'As roles que alcancam este escopo nao incluem a permissao exigida.',
  explicitly_denied: 'Uma role nega explicitamente esta permissao.',
  unknown_scope: 'Empresa ou conta informada nao existe neste tenant.',
};

/**
 * Uma concessao cobre o alvo?
 *
 *   platform -> cobre tudo, sempre.
 *   tenant   -> cobre qualquer conta/empresa do tenant corrente.
 *   account  -> cobre a propria conta e as empresas dela.
 *   company  -> cobre exatamente aquela empresa.
 */
export async function grantCovers(
  grant: Grant,
  target: ScopeTarget,
  resolver: ScopeResolver,
): Promise<boolean> {
  switch (grant.level) {
    case 'platform':
      return true;

    case 'tenant':
      return true; // o tenant ja foi resolvido pelo subdominio antes de chegar aqui

    case 'account': {
      if (grant.scopeId === null) return false;
      if (target.accountId && target.accountId === grant.scopeId) return true;
      if (target.companyId) {
        const owner = await resolver.accountOfCompany(target.companyId);
        return owner === grant.scopeId;
      }
      // Sem alvo especifico: uma concessao de conta cobre o "escopo dela mesma".
      return target.accountId === null && target.companyId === null;
    }

    case 'company': {
      if (grant.scopeId === null) return false;
      // Alcance so desce na hierarquia: uma concessao de empresa nunca cobre
      // uma acao mirada na conta, mesmo que a empresa pertenca a ela.
      return target.companyId !== null && target.companyId === grant.scopeId;
    }
  }
}

export interface AuthorizeInput {
  readonly principal: Principal;
  readonly permission: Permission;
  readonly target: ScopeTarget;
  readonly resolver: ScopeResolver;
  /** Nivel minimo exigido pela rota (ex.: rotas de plataforma exigem `platform`). */
  readonly minLevel?: AccessLevel;
}

export async function authorize(input: AuthorizeInput): Promise<AccessDecision> {
  const { principal, permission, target, resolver, minLevel } = input;

  if (principal.grants.length === 0) {
    return { allowed: false, permission, reason: 'no_grants', message: DENY_MESSAGES.no_grants, nearMisses: [] };
  }

  const eligible: Grant[] = [];
  for (const grant of principal.grants) {
    if (minLevel && !levelReaches(grant.level, minLevel)) continue;
    if (await grantCovers(grant, target, resolver)) eligible.push(grant);
  }

  if (eligible.length === 0) {
    return { allowed: false, permission, reason: 'out_of_scope', message: DENY_MESSAGES.out_of_scope, nearMisses: [] };
  }

  // Concessoes de maior alcance decidem primeiro: elas sao as mais "fortes".
  eligible.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);

  const allowing: { grant: Grant; pattern: PermissionPattern }[] = [];
  for (const grant of eligible) {
    const match = matchPermission(grant.permissions, permission);
    if (match.denied) {
      return {
        allowed: false,
        permission,
        reason: 'explicitly_denied',
        message: `${DENY_MESSAGES.explicitly_denied} Role: ${grant.roleName} (${match.pattern}).`,
        nearMisses: [{ grantId: grant.id, level: grant.level, roleName: grant.roleName }],
      };
    }
    if (match.granted && match.pattern) allowing.push({ grant, pattern: match.pattern });
  }

  const winner = allowing[0];
  if (!winner) {
    return {
      allowed: false,
      permission,
      reason: 'permission_denied',
      message: DENY_MESSAGES.permission_denied,
      nearMisses: eligible.map((g) => ({ grantId: g.id, level: g.level, roleName: g.roleName })),
    };
  }

  return {
    allowed: true,
    permission,
    via: {
      grantId: winner.grant.id,
      level: winner.grant.level,
      scopeId: winner.grant.scopeId,
      roleName: winner.grant.roleName,
      pattern: winner.pattern,
    },
    alternatives: allowing.slice(1).map((a) => `${a.grant.roleName}@${a.grant.level}`),
  };
}

/** Conjunto efetivo de permissoes de um principal para um alvo - usado pela UI para esconder menus. */
export async function effectivePermissions(
  principal: Principal,
  target: ScopeTarget,
  resolver: ScopeResolver,
  catalog: readonly Permission[],
): Promise<Permission[]> {
  const result: Permission[] = [];
  for (const permission of catalog) {
    const decision = await authorize({ principal, permission, target, resolver });
    if (decision.allowed) result.push(permission);
  }
  return result;
}

/** Maior alcance que o usuario possui - define o que a UI oferece como troca de contexto. */
export function highestLevel(principal: Principal): AccessLevel | null {
  let best: AccessLevel | null = null;
  for (const grant of principal.grants) {
    if (best === null || LEVEL_RANK[grant.level] < LEVEL_RANK[best]) best = grant.level;
  }
  return best;
}
