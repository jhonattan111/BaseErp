import { createQueryBuilder } from '../../core/db/query.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import { badRequest, notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { accounts, companies, type TenantDatabase } from '../../db/tenant/entities.js';
import type { CompanyListItemDto } from './org.dto.js';

interface CompanyPayload {
  accountId?: string;
  name?: string;
  legalName?: string | null;
  document?: string | null;
  city?: string | null;
  state?: string | null;
  status?: 'active' | 'inactive' | 'archived';
}

@Controller({
  prefix: '/api/org/companies',
  resource: 'org.companies',
  title: 'Empresas',
  plane: 'tenant',
  tags: ['Organizacao'],
})
export class CompaniesController {
  @Get('/', { summary: 'Lista as empresas que o usuario alcanca' })
  async list(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    let query = qb
      .selectFrom('companies as c')
      .innerJoin('accounts as a', 'a.id', 'c.account_id')
      .selectAll('c')
      .select('a.name as account_name')
      .orderBy(['a.name', 'c.name']);

    if (ctx.query.accountId) query = query.where('c.account_id', '=', ctx.query.accountId);
    if (ctx.query.status) query = query.where('c.status', '=', ctx.query.status as 'active');

    const rows = await query.execute();

    const visible: CompanyListItemDto[] = [];
    for (const row of rows) {
      const decision = await ctx.explain('org.companies.view', { companyId: row.id });
      if (!decision.allowed) continue;
      const { account_name, ...model } = row;
      visible.push({ ...camelize(model), accountName: account_name });
    }

    return { companies: visible, total: visible.length };
  }

  @Get('/:companyId', { summary: 'Detalha uma empresa' })
  async detail(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const row = await qb
      .selectFrom('companies as c')
      .innerJoin('accounts as a', 'a.id', 'c.account_id')
      .selectAll('c')
      .select('a.name as account_name')
      .where('c.id', '=', ctx.params.companyId!)
      .executeTakeFirst();

    if (!row) throw notFound('Empresa nao encontrada.');
    const { account_name, ...model } = row;
    return { ...camelize(model), accountName: account_name };
  }

  @Post('/', {
    successStatus: 201,
    minLevel: 'account',
    summary: 'Cria uma empresa dentro de uma conta',
    description:
      'A permissao e conferida contra a CONTA, nao contra a empresa - que ainda nao existe e portanto nao tem escopo.',
  })
  async create(ctx: ActionContext<CompanyPayload>) {
    const name = ctx.body.name?.trim();
    const accountId = ctx.body.accountId;
    if (!name || !accountId) throw badRequest('Informe accountId e name.');

    if (!(await repository(ctx.db, accounts).findById(accountId))) {
      throw notFound('Conta informada nao existe.');
    }
    await ctx.require('org.companies.create', { accountId });

    const created = await repository(ctx.db, companies).insert({
      account_id: accountId,
      name,
      legal_name: ctx.body.legalName ?? null,
      document: ctx.body.document ?? null,
      city: ctx.body.city ?? null,
      state: ctx.body.state ?? null,
      status: 'active',
    });

    await ctx.audit('org.companies.create', { companyId: created.id, accountId, name });
    return camelize(created);
  }

  @Put('/:companyId', { summary: 'Atualiza uma empresa' })
  async update(ctx: ActionContext<CompanyPayload>) {
    const repo = repository(ctx.db, companies);
    const company = await repo.findById(ctx.params.companyId!);
    if (!company) throw notFound('Empresa nao encontrada.');

    const updated = await repo.update(company.id, {
      name: ctx.body.name?.trim() ?? company.name,
      legal_name: ctx.body.legalName ?? company.legal_name,
      document: ctx.body.document ?? company.document,
      city: ctx.body.city ?? company.city,
      state: ctx.body.state ?? company.state,
      status: ctx.body.status ?? company.status,
      updated_at: new Date().toISOString(),
    });

    await ctx.audit('org.companies.update', { companyId: company.id });
    return updated ? camelize(updated) : null;
  }

  @Delete('/:companyId', { successStatus: 204, minLevel: 'account', summary: 'Arquiva uma empresa' })
  async remove(ctx: ActionContext) {
    const updated = await repository(ctx.db, companies).update(ctx.params.companyId!, {
      status: 'archived',
      updated_at: new Date().toISOString(),
    });
    if (!updated) throw notFound('Empresa nao encontrada.');

    await ctx.audit('org.companies.delete', { companyId: ctx.params.companyId });
    return null;
  }
}
