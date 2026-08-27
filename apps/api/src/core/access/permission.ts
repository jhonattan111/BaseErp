/**
 * Uma permissao e sempre `resource.action`.
 *
 * O catalogo nao e escrito a mao: ele e DERIVADO do codigo. Cada controller
 * declara um `resource`, cada metodo declara (ou herda do verbo HTTP) uma
 * `action`. Ver `core/http/controller.ts`.
 */

export type Permission = string;

/** Padroes aceitos numa role: `*`, `finance.*`, `finance.view`, e a negacao `!finance.delete`. */
export type PermissionPattern = string;

export interface PermissionMatch {
  readonly granted: boolean;
  readonly pattern: PermissionPattern | null;
  /** Negacoes tem prioridade sobre concessoes, independentemente da ordem. */
  readonly denied: boolean;
}

const NEGATION = '!';

export function parsePattern(pattern: PermissionPattern): { negated: boolean; value: string } {
  return pattern.startsWith(NEGATION)
    ? { negated: true, value: pattern.slice(1) }
    : { negated: false, value: pattern };
}

function patternMatches(value: string, permission: Permission): boolean {
  if (value === '*') return true;
  if (value === permission) return true;
  if (value.endsWith('.*')) {
    const prefix = value.slice(0, -1); // mantem o ponto: 'finance.'
    return permission.startsWith(prefix);
  }
  return false;
}

/**
 * Avalia uma permissao contra uma lista de padroes.
 * Regra: negacao explicita ganha de qualquer concessao; padrao mais especifico
 * so importa para explicar a decisao, nao para o resultado.
 */
export function matchPermission(patterns: readonly PermissionPattern[], permission: Permission): PermissionMatch {
  let granted: PermissionPattern | null = null;

  for (const raw of patterns) {
    const { negated, value } = parsePattern(raw);
    if (!patternMatches(value, permission)) continue;
    if (negated) return { granted: false, pattern: raw, denied: true };
    if (granted === null || value.length > parsePattern(granted).value.length) {
      granted = raw;
    }
  }

  return { granted: granted !== null, pattern: granted, denied: false };
}

/** Acao padrao inferida a partir do verbo HTTP quando o metodo nao nomeia uma. */
export const DEFAULT_ACTION_BY_METHOD: Record<string, string> = {
  GET: 'view',
  HEAD: 'view',
  POST: 'create',
  PUT: 'update',
  PATCH: 'update',
  DELETE: 'delete',
};

export function buildPermission(resource: string, action: string): Permission {
  return `${resource}.${action}`;
}

export interface PermissionDescriptor {
  readonly permission: Permission;
  readonly resource: string;
  readonly action: string;
  readonly description: string;
  /** Nivel minimo capaz de exercer a permissao (ex.: gestao de tenant nao existe no nivel empresa). */
  readonly minLevel: string;
  /** Em qual plano a permissao existe: plataforma, tenant ou ambos. */
  readonly plane: 'control' | 'tenant' | 'any';
  readonly method: string;
  readonly path: string;
}
