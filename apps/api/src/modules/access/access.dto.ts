import type { AccessLevel } from '../../core/access/levels.js';

/**
 * Contratos que a API expoe. Sao eles que o Angular consome - o modelo do
 * banco fica do lado de ca da fronteira.
 */

export interface RoleDto {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  /** Alcance maximo em que a role pode ser concedida. */
  readonly maxLevel: AccessLevel;
  readonly maxLevelLabel: string;
  readonly isSystem: boolean;
  readonly permissions: string[];
  /** Quantas concessoes usam esta role - bloqueia a exclusao. */
  readonly grantCount: number;
}

export interface GrantDto {
  readonly id: string;
  readonly userId: string;
  readonly roleId: string;
  readonly roleName: string;
  readonly roleSlug: string;
  readonly level: AccessLevel;
  readonly levelLabel: string;
  readonly scopeId: string | null;
  /** Nome da conta ou empresa do escopo, para a UI nao ter que resolver o id. */
  readonly scopeName: string | null;
  readonly expiresAt: string | null;
  readonly createdAt: string;
}

export interface UserDto {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
  readonly grants: GrantDto[];
}

export interface AuditEntryDto {
  readonly id: string;
  readonly actorId: string | null;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly permission: string | null;
  readonly scopeLevel: string | null;
  readonly scopeId: string | null;
  readonly outcome: string;
  readonly payload: Record<string, unknown> | null;
  readonly ip: string | null;
  readonly createdAt: string;
}
