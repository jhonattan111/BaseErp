import { ACCESS_LEVELS, LEVEL_LABEL, LEVEL_RANK, grantableLevels } from '../../core/access/levels.js';
import { listDrivers } from '../../core/db/registry.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Get, getControllers, joinPath } from '../../core/http/controller.js';

/**
 * Metadados do proprio sistema.
 *
 * E aqui que o showroom fica evidente: o catalogo de permissoes, o mapa de
 * rotas e a lista de drivers nao sao mantidos a mao - saem da introspeccao
 * dos controllers e do registro de drivers.
 */
@Controller({
  prefix: '/api/meta',
  title: 'Metadados',
  plane: 'any',
  tags: ['Metadados'],
})
export class MetaController {
  @Get('/health', { public: true, summary: 'Sonda de disponibilidade' })
  async health(ctx: ActionContext) {
    const runtime = ctx.request.server.runtime;
    let controlOk = true;
    try {
      await runtime.control.ping();
    } catch {
      controlOk = false;
    }
    return {
      status: controlOk ? 'ok' : 'degraded',
      plane: ctx.request.plane,
      tenant: ctx.tenant ? { slug: ctx.tenant.slug, status: ctx.tenant.status } : null,
      controlDatabase: controlOk ? 'ok' : 'unreachable',
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  @Get('/permissions', {
    authenticatedOnly: true,
    summary: 'Catalogo completo de permissoes, derivado dos controllers',
    description:
      'Cada controller declara um recurso e cada metodo uma acao. A permissao e a juncao dos dois: `recurso.acao`.',
  })
  async permissions(ctx: ActionContext) {
    // No subdominio de um tenant nao faz sentido oferecer permissoes que so
    // existem no plano de controle - elas nunca poderiam ser concedidas la.
    const all = ctx.request.server.runtime.catalog;
    const catalog = ctx.request.plane === 'tenant' ? all.filter((entry) => entry.plane !== 'control') : all;
    const byResource = new Map<string, typeof catalog[number][]>();
    for (const entry of catalog) {
      const list = byResource.get(entry.resource) ?? [];
      list.push(entry);
      byResource.set(entry.resource, list);
    }

    return {
      total: catalog.length,
      resources: [...byResource.entries()]
        .map(([resource, actions]) => ({
          resource,
          actions: actions.map((a) => ({
            permission: a.permission,
            action: a.action,
            method: a.method,
            path: a.path,
            description: a.description,
            minLevel: a.minLevel,
            plane: a.plane,
          })),
        }))
        .sort((a, b) => a.resource.localeCompare(b.resource)),
      wildcards: [
        { pattern: '*', meaning: 'Todas as permissoes.' },
        { pattern: 'finance.*', meaning: 'Todas as acoes do recurso finance.' },
        { pattern: '!finance.delete', meaning: 'Negacao explicita: vence qualquer concessao.' },
      ],
    };
  }

  @Get('/access-levels', {
    authenticatedOnly: true,
    summary: 'Os quatro niveis de alcance e o que cada um enxerga',
  })
  async accessLevels() {
    const reach: Record<string, string> = {
      platform: 'Todos os tenants. E o nivel da operacao do produto.',
      tenant: 'Todas as contas e empresas de um tenant.',
      account: 'Todas as empresas de uma conta (grupo economico).',
      company: 'Uma empresa especifica.',
    };
    return {
      levels: ACCESS_LEVELS.map((level) => ({
        level,
        label: LEVEL_LABEL[level],
        rank: LEVEL_RANK[level],
        reach: reach[level],
        requiresScopeId: level === 'account' || level === 'company',
        canGrantAt: grantableLevels(level),
      })),
    };
  }

  @Get('/drivers', {
    authenticatedOnly: true,
    summary: 'Drivers de banco registrados e sua disponibilidade',
    description: 'A interface de conexao aceita qualquer banco com driver. Estes sao os registrados neste build.',
  })
  async drivers() {
    return {
      drivers: await Promise.all(
        listDrivers().map(async (driver) => ({
          name: driver.name,
          displayName: driver.displayName,
          available: await driver.isAvailable(),
          dialect: driver.dialect.name,
          capabilities: driver.capabilities,
          configFields: driver.configFields,
        })),
      ),
    };
  }

  @Get('/routes', {
    authenticatedOnly: true,
    summary: 'Mapa de rotas com a permissao exigida por cada uma',
  })
  async routes() {
    return {
      controllers: getControllers().map((controller) => ({
        title: controller.title,
        resource: controller.resource,
        plane: controller.plane,
        prefix: controller.prefix,
        minLevel: controller.minLevel ?? null,
        actions: controller.actions.map((action) => ({
          method: action.method,
          url: joinPath(controller.prefix, action.path),
          action: action.resolvedAction,
          permission: action.permission,
          open: Boolean(action.public),
          authenticatedOnly: Boolean(action.authenticatedOnly),
          requiresCompany: Boolean(action.requiresCompany),
        })),
      })),
    };
  }
}
