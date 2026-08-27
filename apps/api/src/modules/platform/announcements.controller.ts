import { createQueryBuilder } from '../../core/db/query.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import { badRequest, notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { tenantAnnouncements, tenants, type ControlDatabase } from '../../db/control/entities.js';

const SEVERITIES = ['info', 'warning', 'critical'] as const;
type Severity = (typeof SEVERITIES)[number];

interface AnnouncementPayload {
  tenantId?: string | null;
  title?: string;
  body?: string;
  severity?: string;
  dismissible?: boolean;
  startsAt?: string;
  endsAt?: string | null;
}

/**
 * Avisos exibidos no painel dos clientes: manutencao, cobranca, novidades.
 * `tenant_id` nulo significa aviso global, para todos os tenants.
 */
@Controller({
  prefix: '/api/platform/announcements',
  resource: 'platform.announcements',
  title: 'Avisos no painel',
  plane: 'control',
  minLevel: 'platform',
  tags: ['Plataforma'],
})
export class PlatformAnnouncementsController {
  @Get('/', { summary: 'Lista avisos publicados' })
  async list(ctx: ActionContext) {
    const qb = createQueryBuilder<ControlDatabase>(ctx.control);
    let query = qb
      .selectFrom('tenant_announcements as a')
      .leftJoin('tenants as t', 't.id', 'a.tenant_id')
      .selectAll('a')
      .select('t.slug as tenant_slug')
      .orderBy('a.starts_at desc');

    if (ctx.query.tenantId) query = query.where('a.tenant_id', '=', ctx.query.tenantId);

    const rows = await query.execute();
    return {
      announcements: rows.map((row) => {
        const { tenant_slug, ...model } = row;
        return { ...camelize(model), tenantSlug: tenant_slug };
      }),
      total: rows.length,
    };
  }

  @Post('/', { successStatus: 201, summary: 'Publica um aviso para um tenant ou para todos' })
  async create(ctx: ActionContext<AnnouncementPayload>) {
    const title = ctx.body.title?.trim();
    const body = ctx.body.body?.trim();
    if (!title || !body) throw badRequest('Informe title e body.');

    const severity = (ctx.body.severity ?? 'info') as Severity;
    if (!SEVERITIES.includes(severity)) {
      throw badRequest(`Severidade invalida. Use uma de: ${SEVERITIES.join(', ')}.`);
    }

    if (ctx.body.tenantId && !(await repository(ctx.control, tenants).findById(ctx.body.tenantId))) {
      throw notFound('Tenant nao encontrado.');
    }

    const created = await repository(ctx.control, tenantAnnouncements).insert({
      tenant_id: ctx.body.tenantId ?? null,
      title,
      body,
      severity,
      dismissible: ctx.body.dismissible !== false,
      starts_at: ctx.body.startsAt ?? new Date().toISOString(),
      ends_at: ctx.body.endsAt ?? null,
      created_by: ctx.principal.id,
    });

    return camelize(created);
  }

  @Delete('/:id', { successStatus: 204, summary: 'Remove um aviso' })
  async remove(ctx: ActionContext) {
    const removed = await repository(ctx.control, tenantAnnouncements).delete(ctx.params.id!);
    if (!removed) throw notFound('Aviso nao encontrado.');
    return null;
  }
}

/**
 * O outro lado do mesmo dado: os avisos que o tenant ve.
 *
 * Roda no plano do tenant mas le do banco de controle - e o unico ponto em que
 * um usuario de tenant enxerga algo do plano da plataforma, e so leitura.
 */
@Controller({
  prefix: '/api/notices',
  resource: 'notices',
  title: 'Avisos da plataforma',
  plane: 'tenant',
  tags: ['Organizacao'],
})
export class TenantNoticesController {
  @Get('/', { authenticatedOnly: true, summary: 'Avisos ativos para este tenant' })
  async list(ctx: ActionContext) {
    const tenant = ctx.tenant!;
    const now = new Date().toISOString();
    const qb = createQueryBuilder<ControlDatabase>(ctx.control);

    const rows = await qb
      .selectFrom('tenant_announcements')
      .select(['id', 'title', 'body', 'severity', 'dismissible', 'starts_at', 'ends_at'])
      .where((eb) => eb.or([eb('tenant_id', 'is', null), eb('tenant_id', '=', tenant.id)]))
      .where('starts_at', '<=', now)
      .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>=', now)]))
      .orderBy('starts_at desc')
      .execute();

    return {
      announcements: rows.map((row) => camelize(row)),
      tenant: {
        slug: tenant.slug,
        status: tenant.status,
        plan: tenant.plan,
        trialEndsAt: tenant.trialEndsAt,
      },
      billingWarning:
        tenant.status === 'past_due'
          ? {
              severity: 'warning',
              title: 'Fatura em aberto',
              body: 'Existe fatura vencida para este tenant. Regularize para evitar a suspensao do acesso.',
            }
          : null,
    };
  }
}
