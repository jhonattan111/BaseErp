import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { authorize, grantCovers, type Grant, type Principal, type ScopeResolver } from './engine.js';
import { matchPermission } from './permission.js';

const ACCOUNT = 'acc-1';
const OTHER_ACCOUNT = 'acc-2';
const COMPANY = 'co-1';
const OTHER_COMPANY = 'co-2';

/** Empresa co-1 pertence a acc-1; co-2 pertence a acc-2. */
const resolver: ScopeResolver = {
  async accountOfCompany(companyId) {
    if (companyId === COMPANY) return ACCOUNT;
    if (companyId === OTHER_COMPANY) return OTHER_ACCOUNT;
    return null;
  },
};

function grant(partial: Partial<Grant>): Grant {
  return {
    id: 'g1',
    level: 'company',
    scopeId: COMPANY,
    roleId: 'r1',
    roleName: 'Role',
    permissions: ['finance.view'],
    ...partial,
  };
}

function principal(grants: Grant[]): Principal {
  return { id: 'u1', kind: 'tenant', email: 'u@x.com', name: 'U', tenantId: 't1', grants };
}

const target = (accountId: string | null, companyId: string | null) => ({
  tenantId: 't1',
  accountId,
  companyId,
});

describe('matchPermission', () => {
  it('casa exato, curinga de recurso e curinga total', () => {
    assert.equal(matchPermission(['finance.view'], 'finance.view').granted, true);
    assert.equal(matchPermission(['finance.*'], 'finance.settle').granted, true);
    assert.equal(matchPermission(['*'], 'qualquer.coisa').granted, true);
    assert.equal(matchPermission(['finance.*'], 'org.companies.view').granted, false);
  });

  it('negacao vence a concessao, em qualquer ordem', () => {
    assert.equal(matchPermission(['finance.*', '!finance.settle'], 'finance.settle').denied, true);
    assert.equal(matchPermission(['!finance.settle', 'finance.*'], 'finance.settle').denied, true);
    assert.equal(matchPermission(['*', '!finance.delete'], 'finance.delete').granted, false);
  });

  it('curinga nao vaza para recurso de prefixo parecido', () => {
    assert.equal(matchPermission(['access.roles.*'], 'access.rolesx.view').granted, false);
  });
});

describe('grantCovers', () => {
  it('plataforma e tenant cobrem qualquer escopo', async () => {
    assert.equal(await grantCovers(grant({ level: 'platform', scopeId: null }), target(null, OTHER_COMPANY), resolver), true);
    assert.equal(await grantCovers(grant({ level: 'tenant', scopeId: null }), target(OTHER_ACCOUNT, null), resolver), true);
  });

  it('conta cobre as empresas dela e nao as das outras', async () => {
    const g = grant({ level: 'account', scopeId: ACCOUNT });
    assert.equal(await grantCovers(g, target(null, COMPANY), resolver), true);
    assert.equal(await grantCovers(g, target(null, OTHER_COMPANY), resolver), false);
    assert.equal(await grantCovers(g, target(ACCOUNT, null), resolver), true);
  });

  it('empresa cobre apenas ela mesma e nunca sobe para a conta', async () => {
    const g = grant({ level: 'company', scopeId: COMPANY });
    assert.equal(await grantCovers(g, target(null, COMPANY), resolver), true);
    assert.equal(await grantCovers(g, target(null, OTHER_COMPANY), resolver), false);
    // O alcance so desce na hierarquia.
    assert.equal(await grantCovers(g, target(ACCOUNT, null), resolver), false);
  });
});

describe('authorize', () => {
  it('sem concessao nenhuma, nega com motivo proprio', async () => {
    const decision = await authorize({
      principal: principal([]),
      permission: 'finance.view',
      target: target(null, COMPANY),
      resolver,
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.allowed === false && decision.reason, 'no_grants');
  });

  it('separa "fora de escopo" de "sem a permissao"', async () => {
    const user = principal([grant({ level: 'company', scopeId: COMPANY, permissions: ['finance.view'] })]);

    const outside = await authorize({
      principal: user,
      permission: 'finance.view',
      target: target(null, OTHER_COMPANY),
      resolver,
    });
    assert.equal(outside.allowed === false && outside.reason, 'out_of_scope');

    const missing = await authorize({
      principal: user,
      permission: 'finance.delete',
      target: target(null, COMPANY),
      resolver,
    });
    assert.equal(missing.allowed === false && missing.reason, 'permission_denied');
  });

  it('a negacao de uma role vence a concessao de outra mais ampla', async () => {
    const user = principal([
      grant({ id: 'g-wide', level: 'account', scopeId: ACCOUNT, permissions: ['finance.*'] }),
      grant({ id: 'g-narrow', level: 'company', scopeId: COMPANY, permissions: ['!finance.settle'] }),
    ]);

    const decision = await authorize({
      principal: user,
      permission: 'finance.settle',
      target: target(null, COMPANY),
      resolver,
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.allowed === false && decision.reason, 'explicitly_denied');
  });

  it('decide pela concessao de maior alcance e lista as alternativas', async () => {
    const user = principal([
      grant({ id: 'g-company', level: 'company', scopeId: COMPANY, permissions: ['finance.view'], roleName: 'Empresa' }),
      grant({ id: 'g-tenant', level: 'tenant', scopeId: null, permissions: ['*'], roleName: 'Tenant' }),
    ]);

    const decision = await authorize({
      principal: user,
      permission: 'finance.view',
      target: target(null, COMPANY),
      resolver,
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.allowed === true && decision.via.level, 'tenant');
    assert.equal(decision.allowed === true && decision.alternatives.length, 1);
  });

  it('minLevel barra quem nao tem alcance suficiente para a rota', async () => {
    const user = principal([grant({ level: 'company', scopeId: COMPANY, permissions: ['*'] })]);

    const decision = await authorize({
      principal: user,
      permission: 'org.accounts.create',
      target: target(null, COMPANY),
      resolver,
      minLevel: 'tenant',
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.allowed === false && decision.reason, 'out_of_scope');
  });
});
