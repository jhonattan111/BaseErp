import { authorize, effectivePermissions, type Principal } from '../../core/access/engine.js';
import { LEVEL_LABEL } from '../../core/access/levels.js';
import { loadTenantPrincipal } from '../../core/access/repository.js';
import type { ActionContext, AnyActionContext } from '../../core/http/context.js';
import { Controller, Get, Post } from '../../core/http/controller.js';
import { badRequest, notFound } from '../../core/http/errors.js';
import { createQueryBuilder } from '../../core/db/query.js';
import type { TenantDatabase } from '../../db/tenant/entities.js';
import { listAudit } from './access.repository.js';

interface ExplainPayload {
  permission?: string;
  userId?: string;
  accountId?: string | null;
  companyId?: string | null;
}

/**
 * O explicador de acesso.
 *
 * A pergunta que todo ERP multi-tenant recebe do suporte e "por que o fulano
 * nao consegue ver isso?". Aqui essa pergunta tem endpoint: a resposta mostra
 * qual concessao decidiu, qual padrao casou e quais chegaram perto.
 */
@Controller({
  prefix: '/api/access',
  resource: 'access',
  title: 'Diagnostico de acesso',
  plane: 'tenant',
  tags: ['Controle de acesso'],
})
export class AccessInsightController {
  private async subject(ctx: AnyActionContext, userId?: string): Promise<Principal> {
    if (!userId || userId === ctx.principal.id) return ctx.principal;
    await ctx.require('access.users.view');
    const principal = await loadTenantPrincipal(ctx.db, userId, ctx.tenant!.id);
    if (!principal) throw notFound('Usuario nao encontrado ou inativo.');
    return principal;
  }

  @Post('/explain', {
    action: 'explain',
    successStatus: 200,
    authenticatedOnly: true,
    summary: 'Por que este usuario pode (ou nao pode) executar esta acao',
  })
  async explain(ctx: ActionContext<ExplainPayload>) {
    const permission = ctx.body.permission;
    if (!permission) throw badRequest('Informe a permissao a ser avaliada.');

    const principal = await this.subject(ctx, ctx.body.userId);
    const target = {
      tenantId: ctx.tenant?.id ?? null,
      accountId: ctx.body.accountId ?? ctx.scope.accountId,
      companyId: ctx.body.companyId ?? ctx.scope.companyId,
    };

    const decision = await authorize({ principal, permission, target, resolver: ctx.request.scopeResolver });

    return {
      question: {
        user: { id: principal.id, name: principal.name, email: principal.email },
        permission,
        target,
      },
      decision,
      consideredGrants: principal.grants.map((grant) => ({
        id: grant.id,
        role: grant.roleName,
        level: grant.level,
        levelLabel: LEVEL_LABEL[grant.level],
        scopeId: grant.scopeId,
        permissions: grant.permissions,
      })),
    };
  }

  @Get('/matrix', {
    action: 'matrix',
    minLevel: 'account',
    summary: 'Matriz permissao x empresa para um usuario',
    description: 'Mostra de forma tabular onde cada permissao vale. E a visao que o suporte precisa ver.',
  })
  async matrix(ctx: ActionContext) {
    const principal = await this.subject(ctx, ctx.query.userId);
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const companies = await qb
      .selectFrom('companies')
      .select(['id', 'name', 'account_id'])
      .where('status', '=', 'active')
      .orderBy('name')
      .execute();
    const catalog = ctx.request.server.runtime.catalog.map((entry) => entry.permission);
    const filter = ctx.query.resource;
    const permissions = filter ? catalog.filter((p) => p.startsWith(`${filter}.`)) : catalog;

    const rows = [];
    for (const permission of permissions) {
      const cells: Record<string, boolean> = {};
      for (const company of companies) {
        const decision = await authorize({
          principal,
          permission,
          target: { tenantId: ctx.tenant!.id, accountId: null, companyId: company.id },
          resolver: ctx.request.scopeResolver,
        });
        cells[company.id] = decision.allowed;
      }
      rows.push({ permission, cells });
    }

    return {
      user: { id: principal.id, name: principal.name },
      companies: companies.map((c) => ({ id: c.id, name: c.name, accountId: c.account_id })),
      rows,
    };
  }

  @Get('/my-permissions', {
    action: 'my-permissions',
    authenticatedOnly: true,
    summary: 'Permissoes efetivas do usuario logado no escopo atual',
  })
  async myPermissions(ctx: ActionContext) {
    const catalog = ctx.request.server.runtime.catalog.map((entry) => entry.permission);
    return {
      scope: ctx.scope,
      permissions: await effectivePermissions(ctx.principal, ctx.scope, ctx.request.scopeResolver, catalog),
    };
  }

  @Get('/audit', { action: 'audit', summary: 'Trilha de auditoria do tenant', minLevel: 'account' })
  async audit(ctx: ActionContext) {
    const entries = await listAudit(ctx.db, {
      actorId: ctx.query.actorId,
      outcome: ctx.query.outcome,
      limit: Number(ctx.query.limit ?? 100),
    });
    return { entries, total: entries.length };
  }
}
