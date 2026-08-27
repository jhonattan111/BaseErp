/**
 * Os quatro niveis de alcance do BaseErp.
 *
 *   platform  -> gere todos os tenants (operacao do produto)
 *   tenant    -> gere todas as contas de um tenant (o cliente que assinou)
 *   account   -> gere todas as empresas de uma conta (um grupo economico)
 *   company   -> gere uma empresa (um CNPJ)
 *
 * O nivel diz QUAO LONGE a permissao alcanca. A permissao diz O QUE pode ser
 * feito dentro desse alcance. Os dois sao ortogonais: um usuario pode ter
 * `finance.view` no nivel `tenant` (ve o financeiro de todas as empresas) e
 * `finance.update` apenas no nivel `company` (so edita a empresa dele).
 */

export const ACCESS_LEVELS = ['platform', 'tenant', 'account', 'company'] as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** Menor numero = maior alcance. */
export const LEVEL_RANK: Record<AccessLevel, number> = {
  platform: 0,
  tenant: 1,
  account: 2,
  company: 3,
};

export const LEVEL_LABEL: Record<AccessLevel, string> = {
  platform: 'Plataforma',
  tenant: 'Tenant',
  account: 'Conta',
  company: 'Empresa',
};

export function isAccessLevel(value: unknown): value is AccessLevel {
  return typeof value === 'string' && (ACCESS_LEVELS as readonly string[]).includes(value);
}

/** `a` alcanca tudo que `b` alcanca? (comparacao apenas de nivel, sem escopo) */
export function levelReaches(a: AccessLevel, b: AccessLevel): boolean {
  return LEVEL_RANK[a] <= LEVEL_RANK[b];
}

/** Niveis que um usuario de nivel `level` pode conceder a outros: nunca acima do proprio. */
export function grantableLevels(level: AccessLevel): AccessLevel[] {
  return ACCESS_LEVELS.filter((candidate) => LEVEL_RANK[candidate] >= LEVEL_RANK[level]);
}

/** O nivel exige um escopo concreto? platform e tenant sao implicitos no contexto da requisicao. */
export function levelRequiresScope(level: AccessLevel): boolean {
  return level === 'account' || level === 'company';
}
