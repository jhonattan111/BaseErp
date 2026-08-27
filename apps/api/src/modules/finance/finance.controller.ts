import { createQueryBuilder, sql } from '../../core/db/query.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import { badRequest, notFound } from '../../core/http/errors.js';
import { repository, type Where } from '../../core/model/repository.js';
import { financeEntries, type FinanceEntry, type TenantDatabase } from '../../db/tenant/entities.js';
import type { FinanceEntryDto, FinanceListDto } from './finance.dto.js';

interface EntryPayload {
  kind?: 'payable' | 'receivable';
  description?: string;
  counterparty?: string | null;
  amount?: number;
  dueDate?: string;
}

/**
 * Modulo de demonstracao. E o exemplo do enunciado, tal e qual:
 *
 *   GET  /api/finance            -> finance.view    (acao "ver")
 *   PUT  /api/finance/:id        -> finance.update  (acao "editar")
 *   POST /api/finance/:id/settle -> finance.settle  (acao nomeada)
 *
 * Nada aqui sabe o que e um tenant ou um nivel de acesso: o controller so
 * declara o recurso e as acoes. O resto ja aconteceu antes do handler rodar.
 */
@Controller({
  prefix: '/api/finance',
  resource: 'finance',
  title: 'Financeiro',
  plane: 'tenant',
  tags: ['Financeiro'],
})
export class FinanceController {
  @Get('/', {
    requiresCompany: true,
    summary: 'Lista lancamentos da empresa em contexto',
    description: 'A empresa vem do header x-company-id. Sem ela a rota nem chega ao handler.',
  })
  async list(ctx: ActionContext): Promise<FinanceListDto> {
    const companyId = ctx.scope.companyId!;
    const repo = repository(ctx.db, financeEntries);

    const where: Where<FinanceEntry> = {
      company_id: companyId,
      ...(ctx.query.kind ? { kind: ctx.query.kind as 'payable' } : {}),
      ...(ctx.query.status ? { status: ctx.query.status as 'open' } : {}),
      ...(ctx.query.from || ctx.query.to
        ? {
            due_date: ctx.query.from
              ? { gte: ctx.query.from }
              : { lte: ctx.query.to as string },
          }
        : {}),
    };

    const page = await repo.paginate(where, {
      page: Number(ctx.query.page ?? 1),
      pageSize: Number(ctx.query.pageSize ?? 50),
      orderBy: [{ column: 'due_date', direction: 'asc' }],
    });

    const totals = await this.totalsFor(ctx, companyId);

    return {
      entries: page.items.map((entry) => camelize(entry) as FinanceEntryDto),
      totals,
      companyId,
      page: page.page,
      pageSize: page.pageSize,
      pages: page.pages,
      total: page.total,
    };
  }

  /** Agregacao: trabalho do query builder, nao do repositorio. */
  private async totalsFor(ctx: ActionContext, companyId: string) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const row = await qb
      .selectFrom('finance_entries')
      .select((eb) => [
        eb.fn
          .sum(
            eb
              .case()
              .when('kind', '=', 'payable')
              .then(eb.ref('amount'))
              .else(0)
              .end(),
          )
          .as('payable'),
        eb.fn
          .sum(
            eb
              .case()
              .when('kind', '=', 'receivable')
              .then(eb.ref('amount'))
              .else(0)
              .end(),
          )
          .as('receivable'),
        eb.fn.countAll().as('quantity'),
      ])
      .where('company_id', '=', companyId)
      .where('status', '=', 'open')
      .executeTakeFirst();

    const overdue = await qb
      .selectFrom('finance_entries')
      .select((eb) => eb.fn.countAll().as('total'))
      .where('company_id', '=', companyId)
      .where('status', '=', 'open')
      .where('due_date', '<', new Date().toISOString())
      .executeTakeFirst();

    const payable = Number(row?.payable ?? 0);
    const receivable = Number(row?.receivable ?? 0);

    return {
      openPayable: payable,
      openReceivable: receivable,
      balance: receivable - payable,
      overdueCount: Number(overdue?.total ?? 0),
    };
  }

  @Get('/reports/summary', {
    action: 'export',
    requiresCompany: true,
    summary: 'Resumo por situacao - permissao separada da leitura',
    description: 'Mostra que uma rota GET pode carregar uma acao propria em vez da acao view padrao.',
  })
  async summary(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const buckets = await qb
      .selectFrom('finance_entries')
      .select((eb) => ['kind', 'status', eb.fn.countAll().as('quantity'), eb.fn.sum('amount').as('total')])
      .where('company_id', '=', ctx.scope.companyId!)
      .groupBy(['kind', 'status'])
      .execute();

    return {
      companyId: ctx.scope.companyId,
      buckets: buckets.map((bucket) => ({
        kind: bucket.kind,
        status: bucket.status,
        quantity: Number(bucket.quantity),
        total: Number(bucket.total ?? 0),
      })),
    };
  }

  @Get('/reports/by-company', {
    action: 'consolidate',
    summary: 'Consolidado entre empresas - so mostra as que o usuario alcanca',
    description:
      'Aqui a consulta pesada e o motor de permissoes se encontram: o join roda uma vez e o filtro de escopo e aplicado sobre o resultado.',
  })
  async byCompany(ctx: ActionContext) {
    const qb = createQueryBuilder<TenantDatabase>(ctx.db);
    const rows = await qb
      .selectFrom('companies as c')
      .innerJoin('accounts as a', 'a.id', 'c.account_id')
      .leftJoin('finance_entries as e', (join) =>
        join.onRef('e.company_id', '=', 'c.id').on('e.status', '=', 'open'),
      )
      .select((eb) => [
        'c.id as company_id',
        'c.name as company_name',
        'a.name as account_name',
        eb.fn
          .sum(eb.case().when('e.kind', '=', 'payable').then(eb.ref('e.amount')).else(0).end())
          .as('open_payable'),
        eb.fn
          .sum(eb.case().when('e.kind', '=', 'receivable').then(eb.ref('e.amount')).else(0).end())
          .as('open_receivable'),
      ])
      .where('c.status', '=', 'active')
      .groupBy(['c.id', 'c.name', 'a.name'])
      .orderBy(['a.name', 'c.name'])
      .execute();

    const visible = [];
    for (const row of rows) {
      const decision = await ctx.explain('finance.view', { companyId: row.company_id });
      if (!decision.allowed) continue;
      const openPayable = Number(row.open_payable ?? 0);
      const openReceivable = Number(row.open_receivable ?? 0);
      visible.push({
        companyId: row.company_id,
        companyName: row.company_name,
        accountName: row.account_name,
        openPayable,
        openReceivable,
        balance: openReceivable - openPayable,
      });
    }

    return { companies: visible, total: visible.length };
  }

  @Get('/:id', { requiresCompany: true, summary: 'Detalha um lancamento' })
  async detail(ctx: ActionContext) {
    const entry = await repository(ctx.db, financeEntries).findOne({
      id: ctx.params.id!,
      company_id: ctx.scope.companyId!,
    });
    if (!entry) throw notFound('Lancamento nao encontrado nesta empresa.');
    return camelize(entry);
  }

  @Post('/', { requiresCompany: true, successStatus: 201, summary: 'Cria um lancamento' })
  async create(ctx: ActionContext<EntryPayload>) {
    const { kind, description, amount, dueDate } = ctx.body;
    if (kind !== 'payable' && kind !== 'receivable') throw badRequest('kind deve ser payable ou receivable.');
    if (!description?.trim()) throw badRequest('Informe a descricao.');
    if (typeof amount !== 'number' || amount <= 0) throw badRequest('amount deve ser um numero positivo.');
    if (!dueDate) throw badRequest('Informe a data de vencimento (dueDate).');

    const created = await repository(ctx.db, financeEntries).insert({
      company_id: ctx.scope.companyId!,
      kind,
      description: description.trim(),
      counterparty: ctx.body.counterparty ?? null,
      amount,
      due_date: dueDate,
      status: 'open',
      created_by: ctx.principal.id,
    });

    await ctx.audit('finance.create', { entryId: created.id, kind, amount });
    return camelize(created);
  }

  @Post('/import', {
    action: 'import',
    requiresCompany: true,
    summary: 'Importa lancamentos em lote',
    description:
      'Carga em bloco pelo repositorio: um INSERT com varios VALUES por bloco, dentro de uma transacao. E o caminho para importacao e migracao de dados.',
  })
  async importMany(ctx: ActionContext<{ entries?: EntryPayload[] }>) {
    const rows = ctx.body.entries ?? [];
    if (rows.length === 0) throw badRequest('Envie ao menos um lancamento em "entries".');
    if (rows.length > 5000) throw badRequest('Importe no maximo 5000 lancamentos por chamada.');

    const companyId = ctx.scope.companyId!;
    const prepared = rows.map((row, index) => {
      if (row.kind !== 'payable' && row.kind !== 'receivable') {
        throw badRequest(`Linha ${index + 1}: kind deve ser payable ou receivable.`);
      }
      if (!row.description?.trim()) throw badRequest(`Linha ${index + 1}: informe a descricao.`);
      if (typeof row.amount !== 'number' || row.amount <= 0) {
        throw badRequest(`Linha ${index + 1}: amount deve ser um numero positivo.`);
      }
      if (!row.dueDate) throw badRequest(`Linha ${index + 1}: informe dueDate.`);

      return {
        company_id: companyId,
        kind: row.kind,
        description: row.description.trim(),
        counterparty: row.counterparty ?? null,
        amount: row.amount,
        due_date: row.dueDate,
        status: 'open' as const,
        created_by: ctx.principal.id,
      };
    });

    const inserted = await ctx.db.transaction((tx) =>
      repository(tx, financeEntries).insertMany(prepared),
    );

    await ctx.audit('finance.import', { companyId, inserted });
    return { inserted };
  }

  @Put('/:id', { requiresCompany: true, summary: 'Edita um lancamento em aberto' })
  async update(ctx: ActionContext<EntryPayload>) {
    const repo = repository(ctx.db, financeEntries);
    const entry = await repo.findOne({ id: ctx.params.id!, company_id: ctx.scope.companyId! });
    if (!entry) throw notFound('Lancamento nao encontrado nesta empresa.');
    if (entry.status !== 'open') throw badRequest('Somente lancamentos em aberto podem ser editados.');

    const updated = await repo.update(entry.id, {
      description: ctx.body.description?.trim() ?? entry.description,
      counterparty: ctx.body.counterparty ?? entry.counterparty,
      amount: ctx.body.amount ?? entry.amount,
      due_date: ctx.body.dueDate ?? entry.due_date,
      updated_at: new Date().toISOString(),
    });

    await ctx.audit('finance.update', { entryId: entry.id });
    return updated ? camelize(updated) : null;
  }

  @Post('/:id/settle', {
    action: 'settle',
    requiresCompany: true,
    summary: 'Baixa um lancamento',
    description:
      'Acao nomeada: a permissao vira finance.settle, separada de finance.update. Quem concilia nao precisa poder editar valores.',
  })
  async settle(ctx: ActionContext<{ settledAt?: string }>) {
    const repo = repository(ctx.db, financeEntries);
    const now = new Date().toISOString();

    const changed = await repo.updateWhere(
      { id: ctx.params.id!, company_id: ctx.scope.companyId!, status: 'open' },
      { status: 'settled', settled_at: ctx.body.settledAt ?? now, updated_at: now },
    );
    if (changed === 0) throw notFound('Lancamento em aberto nao encontrado nesta empresa.');

    await ctx.audit('finance.settle', { entryId: ctx.params.id });
    const entry = await repo.findById(ctx.params.id!);
    return entry ? camelize(entry) : null;
  }

  @Delete('/:id', { requiresCompany: true, successStatus: 204, summary: 'Remove um lancamento em aberto' })
  async remove(ctx: ActionContext) {
    const removed = await repository(ctx.db, financeEntries).deleteWhere({
      id: ctx.params.id!,
      company_id: ctx.scope.companyId!,
      status: 'open',
    });
    if (removed === 0) throw notFound('Lancamento em aberto nao encontrado nesta empresa.');

    await ctx.audit('finance.delete', { entryId: ctx.params.id });
    return null;
  }
}
