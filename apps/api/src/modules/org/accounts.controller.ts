import { camelize } from '../../core/http/dto.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { createQueryBuilder } from '../../core/db/query.js';
import { repository } from '../../core/model/repository.js';
import { accounts, companies, type TenantDatabase } from '../../db/tenant/entities.js';
import type { AccountDetailDto, AccountListItemDto } from './org.dto.js';

interface AccountPayload {
  name?: string;
  legalName?: string | null;
  document?: string | null;
  status?: 'active' | 'inactive' | 'archived';
}

/**
 * Contas: o grupo economico dentro do tenant. Uma conta agrupa varias empresas
 * e e o escopo do nivel de acesso "conta".
 */
@Controller({
  prefix: '/api/org/accounts',
  resource: 'org.accounts',
  title: 'Contas',
  plane: 'tenant',
  tags: ['Organizacao'],
})
export class AccountsController {
  @Get('/', {
    summary: 'Lista as contas que o usuario alcanca',
    description: 'A visibilidade linha a linha e decidida pelo mesmo motor que autoriza a rota.',
  })
  async list(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const rows = await qb
      .selectFrom('accounts as a')
      .selectAll('a')
      .select((eb) =>
        eb
          .selectFrom('companies as c')
          .select((inner) => inner.fn.countAll().as('total'))
          .whereRef('c.account_id', '=', 'a.id')
          .as('company_count'),
      )
      .orderBy('a.name')
      .execute();

    const visible: AccountListItemDto[] = [];
    for (const row of rows) {
      const decision = await ctx.explain('org.accounts.view', { accountId: row.id });
      if (!decision.allowed) continue;
      const { company_count, ...model } = row;
      visible.push({ ...camelize(model), companyCount: Number(company_count ?? 0) });
    }

    return { accounts: visible, total: visible.length };
  }

  @Get('/:accountId', { summary: 'Detalha uma conta com as empresas dela' })
  async detail(ctx: ActionContext): Promise<AccountDetailDto> {
    const account = await repository(ctx.db, accounts).findById(ctx.params.accountId!);
    if (!account) throw notFound('Conta nao encontrada.');

    const children = await repository(ctx.db, companies).findMany(
      { account_id: account.id },
      { orderBy: ['name'] },
    );

    return { ...camelize(account), companies: children.map((company) => camelize(company)) };
  }

  @Post('/', { successStatus: 201, minLevel: 'tenant', summary: 'Cria uma conta (exige alcance de tenant)' })
  async create(ctx: ActionContext<AccountPayload>) {
    const name = ctx.body.name?.trim();
    if (!name) throw badRequest('Informe o nome da conta.');

    const created = await repository(ctx.db, accounts).insert({
      name,
      legal_name: ctx.body.legalName ?? null,
      document: ctx.body.document ?? null,
      status: 'active',
    });

    await ctx.audit('org.accounts.create', { accountId: created.id, name });
    return camelize(created);
  }

  @Put('/:accountId', { summary: 'Atualiza uma conta' })
  async update(ctx: ActionContext<AccountPayload>) {
    const repo = repository(ctx.db, accounts);
    const account = await repo.findById(ctx.params.accountId!);
    if (!account) throw notFound('Conta nao encontrada.');

    const updated = await repo.update(account.id, {
      name: ctx.body.name?.trim() ?? account.name,
      legal_name: ctx.body.legalName ?? account.legal_name,
      document: ctx.body.document ?? account.document,
      status: ctx.body.status ?? account.status,
      updated_at: new Date().toISOString(),
    });

    await ctx.audit('org.accounts.update', { accountId: account.id });
    return updated ? camelize(updated) : null;
  }

  @Delete('/:accountId', { successStatus: 204, minLevel: 'tenant', summary: 'Arquiva uma conta sem empresas' })
  async remove(ctx: ActionContext) {
    const repo = repository(ctx.db, accounts);
    const account = await repo.findById(ctx.params.accountId!);
    if (!account) throw notFound('Conta nao encontrada.');

    const active = await repository(ctx.db, companies).count({
      account_id: account.id,
      status: { ne: 'archived' },
    });
    if (active > 0) throw conflict(`A conta ainda possui ${active} empresa(s) ativa(s). Arquive-as antes.`);

    await repo.update(account.id, { status: 'archived', updated_at: new Date().toISOString() });
    await ctx.audit('org.accounts.delete', { accountId: account.id });
    return null;
  }
}
