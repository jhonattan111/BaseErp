import { createQueryBuilder } from '../../core/db/query.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Get, Post, Put } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { asNumber } from '../../core/model/entity.js';
import { repository } from '../../core/model/repository.js';
import { tenantEvents, tenantInvoices, tenants, type ControlDatabase } from '../../db/control/entities.js';
import { recordTenantEvent } from './platform.service.js';

const INVOICE_STATUSES = ['open', 'paid', 'overdue', 'void'] as const;
type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

interface InvoicePayload {
  tenantId?: string;
  reference?: string;
  amount?: number;
  dueDate?: string;
  notes?: string | null;
}

/**
 * Cobranca dos tenants.
 *
 * O gancho interessante para o modelo de acesso e a regua de inadimplencia:
 * ela muda o `status` do tenant, e o pipeline passa a barrar o subdominio
 * inteiro - antes da autenticacao, antes de qualquer permissao.
 */
@Controller({
  prefix: '/api/platform/billing',
  resource: 'platform.billing',
  title: 'Cobranca',
  plane: 'control',
  minLevel: 'platform',
  tags: ['Plataforma'],
})
export class PlatformBillingController {
  @Get('/', { summary: 'Lista faturas com filtros de tenant e situacao' })
  async list(ctx: ActionContext) {
    const qb = createQueryBuilder<ControlDatabase>(ctx.control);

    let query = qb
      .selectFrom('tenant_invoices as i')
      .innerJoin('tenants as t', 't.id', 'i.tenant_id')
      .selectAll('i')
      .select(['t.slug as tenant_slug', 't.name as tenant_name'])
      .orderBy('i.due_date desc');

    if (ctx.query.tenantId) query = query.where('i.tenant_id', '=', ctx.query.tenantId);
    if (ctx.query.status) query = query.where('i.status', '=', ctx.query.status as InvoiceStatus);

    const rows = await query.execute();

    const summary = await qb
      .selectFrom('tenant_invoices')
      .select((eb) => [
        'status',
        eb.fn.sum('amount').as('amount'),
        eb.fn.countAll().as('quantity'),
      ])
      .groupBy('status')
      .execute();

    return {
      invoices: rows.map((row) => {
        const { tenant_slug, tenant_name, ...invoice } = row;
        return { ...camelize(invoice), tenantSlug: tenant_slug, tenantName: tenant_name };
      }),
      summary: summary.map((row) => ({
        status: row.status,
        amount: asNumber(row.amount),
        quantity: asNumber(row.quantity),
      })),
    };
  }

  @Post('/', { successStatus: 201, summary: 'Emite uma fatura para um tenant' })
  async create(ctx: ActionContext<InvoicePayload>) {
    const { tenantId, reference, amount, dueDate } = ctx.body;
    if (!tenantId || !reference || !dueDate) throw badRequest('Informe tenantId, reference e dueDate.');
    if (typeof amount !== 'number' || amount <= 0) throw badRequest('amount deve ser um numero positivo.');

    if (!(await repository(ctx.control, tenants).findById(tenantId))) throw notFound('Tenant nao encontrado.');

    const repo = repository(ctx.control, tenantInvoices);
    if (await repo.findOne({ tenant_id: tenantId, reference })) {
      throw conflict(`Ja existe fatura ${reference} para este tenant.`);
    }

    const created = await repo.insert({
      tenant_id: tenantId,
      reference,
      amount,
      currency: 'BRL',
      status: 'open',
      due_date: dueDate,
      notes: ctx.body.notes ?? null,
    });

    return camelize(created);
  }

  @Put('/:id', { summary: 'Atualiza a situacao de uma fatura' })
  async update(ctx: ActionContext<{ status?: string; notes?: string | null }>) {
    const repo = repository(ctx.control, tenantInvoices);
    const invoice = await repo.findById(ctx.params.id!);
    if (!invoice) throw notFound('Fatura nao encontrada.');

    const status = (ctx.body.status ?? invoice.status) as InvoiceStatus;
    if (!INVOICE_STATUSES.includes(status)) {
      throw badRequest(`Situacao invalida. Use uma de: ${INVOICE_STATUSES.join(', ')}.`);
    }

    const now = new Date().toISOString();
    const updated = await repo.update(invoice.id, {
      status,
      paid_at: status === 'paid' ? now : null,
      notes: ctx.body.notes ?? invoice.notes,
      updated_at: now,
    });

    return updated ? camelize(updated) : null;
  }

  @Post('/run-dunning', {
    action: 'dunning',
    summary: 'Marca faturas vencidas e suspende os tenants inadimplentes',
    description:
      'Regua de cobranca. Passado o periodo de tolerancia o tenant vira `suspended` e o subdominio dele para de responder. Use `dryRun` para simular.',
  })
  async dunning(ctx: ActionContext<{ graceDays?: number; dryRun?: boolean }>) {
    const graceDays = Math.max(Number(ctx.body.graceDays ?? 10), 0);
    const dryRun = ctx.body.dryRun === true;
    const nowIso = new Date().toISOString();
    const graceLimit = new Date(Date.now() - graceDays * 86_400_000).toISOString();

    const invoiceRepo = repository(ctx.control, tenantInvoices);
    const overdue = await invoiceRepo.findMany({ status: 'open', due_date: { lt: nowIso } });

    const qb = createQueryBuilder<ControlDatabase>(ctx.control);
    const toSuspend = await qb
      .selectFrom('tenants as t')
      .innerJoin('tenant_invoices as i', 'i.tenant_id', 't.id')
      .select(['t.id', 't.slug'])
      .where('i.status', 'in', ['open', 'overdue'])
      .where('i.due_date', '<', graceLimit)
      .where('t.status', 'in', ['active', 'trial', 'past_due'])
      .groupBy(['t.id', 't.slug'])
      .execute();

    if (!dryRun) {
      await invoiceRepo.updateWhere(
        { id: { in: overdue.map((invoice) => invoice.id) } },
        { status: 'overdue', updated_at: nowIso },
      );

      const tenantRepo = repository(ctx.control, tenants);
      const eventRepo = repository(ctx.control, tenantEvents);

      for (const tenant of toSuspend) {
        await tenantRepo.update(tenant.id, {
          status: 'suspended',
          blocked_reason: 'Suspensao automatica por fatura em atraso.',
          updated_at: nowIso,
        });
        await eventRepo.insert({
          tenant_id: tenant.id,
          type: 'tenant.dunning',
          actor_email: ctx.principal.email,
          summary: 'Suspenso pela regua de cobranca.',
          payload: { graceDays },
        });
        await ctx.request.server.runtime.tenants.invalidate(tenant.id);
      }

      await recordTenantEvent(
        ctx,
        null,
        'billing.dunning',
        `Regua executada: ${overdue.length} fatura(s) vencida(s), ${toSuspend.length} tenant(s) suspenso(s).`,
      );
    }

    return {
      dryRun,
      graceDays,
      markedOverdue: overdue.length,
      suspended: toSuspend.map((tenant) => tenant.slug),
    };
  }
}
