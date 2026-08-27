import { createQueryBuilder } from '../../core/db/query.js';
import { listDrivers } from '../../core/db/registry.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Get, Post, Put } from '../../core/http/controller.js';
import { camelize } from '../../core/http/dto.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { asNumber } from '../../core/model/entity.js';
import { repository } from '../../core/model/repository.js';
import { newId } from '../../core/security/crypto.js';
import { isValidSlug } from '../../core/tenancy/host.js';
import { redactConfig } from '../../core/tenancy/secrets.js';
import { TENANT_STATUSES, type TenantStatus } from '../../core/tenancy/types.js';
import {
  tenantDatasources,
  tenantEvents,
  tenantInvoices,
  tenants,
  type ControlDatabase,
} from '../../db/control/entities.js';
import { bootstrapTenant } from '../../db/tenant/bootstrap.js';
import type { TenantDetailDto, TenantListItemDto } from './platform.dto.js';
import { recordTenantEvent } from './platform.service.js';

interface CreateTenantPayload {
  slug?: string;
  name?: string;
  plan?: string;
  status?: TenantStatus;
  trialDays?: number;
  dataSource?: { driver?: string; label?: string; config?: Record<string, unknown> };
  admin?: { name?: string; email?: string; password?: string };
  firstAccount?: { name?: string; companyName?: string };
}

/**
 * O painel da plataforma: onde os tenants nascem, sao bloqueados e cobrados.
 *
 * Todas as rotas exigem alcance `platform`, e `plane: 'control'` garante que
 * nenhuma delas seja servida por um subdominio de tenant.
 */
@Controller({
  prefix: '/api/platform/tenants',
  resource: 'platform.tenants',
  title: 'Tenants',
  plane: 'control',
  minLevel: 'platform',
  tags: ['Plataforma'],
})
export class PlatformTenantsController {
  @Get('/', { summary: 'Lista os tenants da plataforma' })
  async list(ctx: ActionContext) {
    const runtime = ctx.request.server.runtime;
    const all = await runtime.tenants.list({ status: ctx.query.status, search: ctx.query.search });

    const qb = createQueryBuilder<ControlDatabase>(ctx.control);
    const overdue = await qb
      .selectFrom('tenant_invoices')
      .select((eb) => ['tenant_id', eb.fn.countAll().as('total')])
      .where('status', 'in', ['open', 'overdue'])
      .where('due_date', '<', new Date().toISOString())
      .groupBy('tenant_id')
      .execute();

    const overdueByTenant = new Map(overdue.map((row) => [row.tenant_id, asNumber(row.total)]));

    const items: TenantListItemDto[] = all.map((tenant) => ({
      ...tenant,
      host: `${tenant.slug}.${runtime.config.rootDomain}`,
      overdueInvoices: overdueByTenant.get(tenant.id) ?? 0,
    }));

    return {
      tenants: items,
      total: items.length,
      liveConnections: runtime.tenants.activeConnections(),
    };
  }

  @Get('/drivers', {
    action: 'view',
    summary: 'Drivers de banco disponiveis para configurar a fonte de dados',
  })
  async drivers() {
    return {
      drivers: await Promise.all(
        listDrivers().map(async (driver) => ({
          name: driver.name,
          displayName: driver.displayName,
          available: await driver.isAvailable(),
          canProvision: driver.capabilities.canProvision,
          configFields: driver.configFields,
        })),
      ),
    };
  }

  @Get('/:id', { summary: 'Detalha um tenant, sua fonte de dados e seu historico' })
  async detail(ctx: ActionContext): Promise<TenantDetailDto> {
    const runtime = ctx.request.server.runtime;
    const tenant = await runtime.tenants.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    const dataSource = await repository(ctx.control, tenantDatasources).findOne({
      tenant_id: tenant.id,
      is_primary: true,
    });
    const events = await repository(ctx.control, tenantEvents).findMany(
      { tenant_id: tenant.id },
      { orderBy: [{ column: 'created_at', direction: 'desc' }], limit: 50 },
    );
    const invoices = await repository(ctx.control, tenantInvoices).findMany(
      { tenant_id: tenant.id },
      { orderBy: [{ column: 'due_date', direction: 'desc' }], limit: 24 },
    );

    return {
      tenant: {
        ...tenant,
        host: `${tenant.slug}.${runtime.config.rootDomain}`,
        overdueInvoices: invoices.filter((invoice) => invoice.status === 'overdue').length,
      },
      dataSource: dataSource
        ? {
            id: dataSource.id,
            label: dataSource.label,
            driver: dataSource.driver,
            config: redactConfig(dataSource.config as Record<string, unknown>),
            lastCheckStatus: dataSource.last_check_status,
            lastCheckAt: dataSource.last_check_at,
            lastCheckError: dataSource.last_check_error,
          }
        : null,
      events: events.map((event) => camelize(event)),
      invoices: invoices.map((invoice) => camelize(invoice)),
    };
  }

  @Post('/', {
    successStatus: 201,
    summary: 'Cria um tenant: provisiona o banco, migra e cria o primeiro administrador',
    description:
      'Um passo so, tres etapas por baixo: provisionar a fonte de dados, aplicar as migrations e povoar roles e o admin inicial.',
  })
  async create(ctx: ActionContext<CreateTenantPayload>) {
    const runtime = ctx.request.server.runtime;
    const slug = ctx.body.slug?.trim().toLowerCase();
    const name = ctx.body.name?.trim();

    if (!slug || !isValidSlug(slug)) {
      throw badRequest('Slug invalido. Use minusculas, numeros e hifen (ex.: acme-industrias).');
    }
    if (runtime.config.platformSubdomains.includes(slug)) {
      throw conflict(`"${slug}" e um subdominio reservado da plataforma.`);
    }
    if (!name) throw badRequest('Informe o nome do tenant.');

    const admin = ctx.body.admin;
    if (!admin?.email || !admin.name || !admin.password) {
      throw badRequest('Informe nome, email e senha do administrador inicial.');
    }
    if (admin.password.length < 8) throw badRequest('A senha do administrador precisa ter ao menos 8 caracteres.');

    const driver = ctx.body.dataSource?.driver ?? runtime.config.tenantProvisioning.driver;
    const config =
      ctx.body.dataSource?.config ??
      (driver === 'sqlite' ? { file: `${runtime.config.tenantProvisioning.directory}/${slug}.db` } : {});

    const status = ctx.body.status ?? 'trial';
    const trialDays = ctx.body.trialDays ?? 14;
    const trialEndsAt = status === 'trial' ? new Date(Date.now() + trialDays * 86_400_000).toISOString() : null;

    const { tenant, connection } = await runtime.tenants.provision({
      slug,
      name,
      plan: ctx.body.plan ?? 'starter',
      status,
      trialEndsAt,
      dataSource: { driver, label: ctx.body.dataSource?.label ?? 'Primario', config },
    });

    const seeded = await bootstrapTenant(connection, {
      admin: { name: admin.name, email: admin.email, password: admin.password },
      account: { name: ctx.body.firstAccount?.name ?? name },
      company: { name: ctx.body.firstAccount?.companyName ?? `${name} Matriz` },
    });

    await recordTenantEvent(ctx, tenant.id, 'tenant.created', `Tenant "${name}" criado por ${ctx.principal.email}.`, {
      driver,
      plan: tenant.plan,
    });

    return {
      tenant: { ...tenant, host: `${tenant.slug}.${runtime.config.rootDomain}` },
      bootstrap: {
        adminUserId: seeded.adminUserId,
        adminEmail: admin.email.toLowerCase(),
        accountId: seeded.accountId,
        companyId: seeded.companyId,
        systemRoles: [...seeded.roleIds.keys()],
      },
      loginAt: `https://${tenant.slug}.${runtime.config.rootDomain}`,
    };
  }

  @Put('/:id', { summary: 'Atualiza nome, plano e situacao do tenant' })
  async update(ctx: ActionContext<{ name?: string; plan?: string; status?: TenantStatus }>) {
    const manager = ctx.request.server.runtime.tenants;
    const tenant = await manager.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    const status = ctx.body.status ?? tenant.status;
    if (!TENANT_STATUSES.includes(status)) {
      throw badRequest(`Situacao invalida. Use uma de: ${TENANT_STATUSES.join(', ')}.`);
    }

    await repository(ctx.control, tenants).update(tenant.id, {
      name: ctx.body.name ?? tenant.name,
      plan: ctx.body.plan ?? tenant.plan,
      status,
      updated_at: new Date().toISOString(),
    });

    if (status !== tenant.status) {
      await recordTenantEvent(ctx, tenant.id, 'tenant.status', `Situacao alterada de ${tenant.status} para ${status}.`);
      // A conexao em cache carrega o status antigo: derrubar forca a releitura.
      await manager.invalidate(tenant.id);
    }

    return manager.findById(tenant.id);
  }

  @Post('/:id/block', {
    action: 'block',
    summary: 'Bloqueia o acesso do tenant',
    description:
      'O bloqueio vale no ato: a proxima requisicao no subdominio do tenant recebe 423 antes mesmo da autenticacao.',
  })
  async block(ctx: ActionContext<{ reason?: string; status?: TenantStatus }>) {
    const manager = ctx.request.server.runtime.tenants;
    const tenant = await manager.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    const reason = ctx.body.reason?.trim();
    if (!reason) throw badRequest('Informe o motivo do bloqueio - ele e exibido ao cliente.');

    const status = ctx.body.status ?? 'suspended';
    await repository(ctx.control, tenants).update(tenant.id, {
      status,
      blocked_reason: reason,
      updated_at: new Date().toISOString(),
    });
    await manager.invalidate(tenant.id);
    await recordTenantEvent(ctx, tenant.id, 'tenant.blocked', `Tenant bloqueado: ${reason}`, { status });

    return manager.findById(tenant.id);
  }

  @Post('/:id/unblock', { action: 'unblock', summary: 'Libera o acesso do tenant' })
  async unblock(ctx: ActionContext<{ status?: TenantStatus }>) {
    const manager = ctx.request.server.runtime.tenants;
    const tenant = await manager.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    await repository(ctx.control, tenants).update(tenant.id, {
      status: ctx.body.status ?? 'active',
      blocked_reason: null,
      updated_at: new Date().toISOString(),
    });
    await manager.invalidate(tenant.id);
    await recordTenantEvent(ctx, tenant.id, 'tenant.unblocked', 'Acesso liberado.');

    return manager.findById(tenant.id);
  }

  @Post('/:id/test-connection', {
    action: 'test-datasource',
    summary: 'Testa a conexao com o banco do tenant e registra o resultado',
  })
  async testConnection(ctx: ActionContext) {
    const dataSource = await repository(ctx.control, tenantDatasources).findOne({
      tenant_id: ctx.params.id!,
      is_primary: true,
    });
    if (!dataSource) throw notFound('Tenant sem fonte de dados primaria.');

    const result = await ctx.request.server.runtime.tenants.healthCheck(dataSource.id);
    await recordTenantEvent(
      ctx,
      ctx.params.id!,
      'datasource.checked',
      result.ok ? 'Conexao verificada com sucesso.' : `Falha na conexao: ${result.error}`,
    );
    return result;
  }

  @Post('/:id/migrate', { action: 'migrate', summary: 'Aplica as migrations pendentes no banco do tenant' })
  async migrate(ctx: ActionContext) {
    const manager = ctx.request.server.runtime.tenants;
    const tenant = await manager.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    const results = await manager.migrateAll();
    const applied = results.find((result) => result.slug === tenant.slug)?.applied ?? [];
    await recordTenantEvent(ctx, tenant.id, 'tenant.migrated', `Migrations aplicadas: ${applied.length}.`, { applied });
    return { slug: tenant.slug, applied };
  }

  @Get('/:id/events', { action: 'events', summary: 'Historico de eventos do tenant' })
  async events(ctx: ActionContext) {
    const events = await repository(ctx.control, tenantEvents).findMany(
      { tenant_id: ctx.params.id! },
      {
        orderBy: [{ column: 'created_at', direction: 'desc' }],
        limit: Math.min(Number(ctx.query.limit ?? 100), 500),
      },
    );
    return { events: events.map((event) => camelize(event)), total: events.length };
  }

  @Post('/:id/support-token', {
    action: 'support',
    summary: 'Emite um token de suporte, somente leitura, para entrar no tenant',
    description:
      'Materializa o nivel plataforma: o operador entra no subdominio do cliente sem existir como usuario la, ' +
      'com um token efemero que carrega apenas as acoes de leitura do catalogo. Cada emissao vira evento no tenant.',
  })
  async supportToken(ctx: ActionContext<{ reason?: string; minutes?: number }>) {
    const runtime = ctx.request.server.runtime;
    const tenant = await runtime.tenants.findById(ctx.params.id!);
    if (!tenant) throw notFound('Tenant nao encontrado.');

    const reason = ctx.body.reason?.trim();
    if (!reason) throw badRequest('Informe o motivo do acesso de suporte - ele fica no historico do tenant.');

    const minutes = Math.min(Math.max(Number(ctx.body.minutes ?? 30), 5), 240);
    const accessToken = ctx.request.server.jwt.sign(
      {
        sub: ctx.principal.id,
        kind: 'tenant',
        tid: tenant.id,
        sid: `support:${newId()}`,
        email: ctx.principal.email,
        support: true,
      },
      { expiresIn: minutes * 60 },
    );

    await recordTenantEvent(ctx, tenant.id, 'tenant.support-access', `Token de suporte emitido: ${reason}`, {
      operator: ctx.principal.email,
      minutes,
    });

    return {
      accessToken,
      expiresInSeconds: minutes * 60,
      host: `${tenant.slug}.${runtime.config.rootDomain}`,
      readOnly: true,
      permissions: runtime.catalog.filter((entry) => entry.action === 'view').map((entry) => entry.permission),
    };
  }
}
