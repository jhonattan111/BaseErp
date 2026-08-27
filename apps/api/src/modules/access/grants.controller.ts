import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post } from '../../core/http/controller.js';
import { notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { userGrants } from '../../db/tenant/entities.js';
import { findGrant, listGrants } from './access.repository.js';
import { assertNotLastTenantAdmin, createGrant, type CreateGrantInput } from './access.service.js';

/**
 * Concessoes: a juncao usuario + role + nivel + escopo.
 *
 * E o registro que responde "quem pode o que, e ate onde".
 */
@Controller({
  prefix: '/api/access/grants',
  resource: 'access.grants',
  title: 'Concessoes de acesso',
  plane: 'tenant',
  minLevel: 'account',
  tags: ['Controle de acesso'],
})
export class GrantsController {
  @Get('/', { summary: 'Lista concessoes, opcionalmente de um usuario' })
  async list(ctx: ActionContext) {
    const grants = await listGrants(ctx.db, ctx.query.userId);
    return { grants, total: grants.length };
  }

  @Post('/', {
    successStatus: 201,
    summary: 'Concede acesso a um usuario',
    description:
      'Valida tres coisas antes de gravar: se voce alcanca o escopo, se o nivel nao ultrapassa o seu, e se voce possui todas as permissoes que a role carrega.',
  })
  async create(ctx: ActionContext<CreateGrantInput>) {
    const id = await createGrant(ctx, ctx.body);
    return findGrant(ctx.db, id);
  }

  @Delete('/:id', { successStatus: 204, summary: 'Revoga uma concessao' })
  async remove(ctx: ActionContext) {
    const grant = await findGrant(ctx.db, ctx.params.id!);
    if (!grant) throw notFound('Concessao nao encontrada.');

    await ctx.require('access.grants.delete', {
      accountId: grant.level === 'account' ? grant.scopeId : null,
      companyId: grant.level === 'company' ? grant.scopeId : null,
    });
    await assertNotLastTenantAdmin(ctx, grant.id);

    await repository(ctx.db, userGrants).delete(grant.id);
    await ctx.audit('access.grants.delete', { grantId: grant.id, userId: grant.userId, level: grant.level });
    return null;
  }
}
