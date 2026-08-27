import { highestLevel } from '../../core/access/engine.js';
import { LEVEL_LABEL } from '../../core/access/levels.js';
import { createQueryBuilder } from '../../core/db/query.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Get } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import type { TenantDatabase } from '../../db/tenant/entities.js';
import type { ContextAccountDto } from './org.dto.js';

/**
 * O seletor de contexto do topo da tela.
 *
 * A UI precisa saber quais empresas o usuario pode escolher e, para cada uma,
 * por qual concessao ele chega la. Isso e o modelo de acesso ficando visivel
 * para o usuario final, nao so para o back-end.
 */
@Controller({
  prefix: '/api/org/context',
  resource: 'org.context',
  title: 'Contexto de trabalho',
  plane: 'tenant',
  tags: ['Organizacao'],
})
export class ContextController {
  @Get('/', {
    authenticatedOnly: true,
    summary: 'Contas e empresas que o usuario logado pode selecionar',
  })
  async list(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const rows = await qb
      .selectFrom('companies as c')
      .innerJoin('accounts as a', 'a.id', 'c.account_id')
      .selectAll('c')
      .select(['a.id as owner_id', 'a.name as owner_name'])
      .where('c.status', '=', 'active')
      .where('a.status', '=', 'active')
      .orderBy(['a.name', 'c.name'])
      .execute();

    const byAccount = new Map<string, ContextAccountDto>();

    for (const row of rows) {
      const decision = await ctx.explain('org.companies.view', {
        accountId: row.owner_id,
        companyId: row.id,
      });
      if (!decision.allowed) continue;

      const entry = byAccount.get(row.owner_id) ?? {
        id: row.owner_id,
        name: row.owner_name,
        companies: [],
      };

      const { owner_id, owner_name, ...model } = row;
      entry.companies.push({
        ...camelize(model),
        // Transparencia: a UI mostra POR QUE o usuario ve esta empresa.
        reachedBy: {
          level: decision.via.level,
          levelLabel: LEVEL_LABEL[decision.via.level],
          role: decision.via.roleName,
        },
      });
      byAccount.set(owner_id, entry);
    }

    const broadest = highestLevel(ctx.principal);
    const accounts = [...byAccount.values()];

    return {
      accounts,
      totalCompanies: accounts.reduce((sum, account) => sum + account.companies.length, 0),
      broadestLevel: broadest,
      broadestLevelLabel: broadest ? LEVEL_LABEL[broadest] : null,
      currentScope: ctx.scope,
    };
  }
}
