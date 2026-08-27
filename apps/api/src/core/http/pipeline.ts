import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Principal, ScopeResolver, ScopeTarget } from '../access/engine.js';
import { SqlScopeResolver, noopScopeResolver } from '../access/repository.js';
import { resolveHost, type HostResolution } from '../tenancy/host.js';
import { TenantBlockedError, TenantNotFoundError, type TenantContext } from '../tenancy/types.js';
import { HttpError, forbidden, notFound } from './errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Plano resolvido pelo host: plataforma ou tenant. */
    plane: 'control' | 'tenant';
    tenantContext: TenantContext | null;
    principal: Principal | null;
    scopeTarget: ScopeTarget;
    scopeResolver: ScopeResolver;
  }
}

const EMPTY_SCOPE: ScopeTarget = Object.freeze({ tenantId: null, accountId: null, companyId: null });

const kScope = Symbol('baseerp.scopeTarget');
const kResolver = Symbol('baseerp.scopeResolver');

function readScopeHeaders(request: FastifyRequest, tenantId: string | null): ScopeTarget {
  const params = (request.params ?? {}) as Record<string, string | undefined>;
  const header = (name: string): string | null => {
    const value = request.headers[name];
    if (Array.isArray(value)) return value[0] ?? null;
    return typeof value === 'string' && value !== '' ? value : null;
  };

  // Parametro de rota tem prioridade sobre header: uma rota /companies/:companyId
  // ja diz explicitamente sobre qual empresa a acao incide.
  return {
    tenantId,
    accountId: params.accountId ?? header('x-account-id'),
    companyId: params.companyId ?? header('x-company-id'),
  };
}

/**
 * Hooks que preparam toda requisicao:
 *   1. descobre o plano pelo host (subdominio)
 *   2. resolve o tenant e abre a conexao
 *   3. monta o alvo de escopo (conta/empresa) para o motor de permissoes
 */
export const requestPipeline = fp(async (app: FastifyInstance) => {
  const { config, tenants } = app.runtime;

  // O Fastify 5 recusa objetos como valor padrao (seriam compartilhados entre
  // requisicoes). Getter + setter sobre um simbolo da o padrao sem esse risco.
  app.decorateRequest('plane', 'control');
  app.decorateRequest('tenantContext', null);
  app.decorateRequest('principal', null);
  app.decorateRequest('scopeTarget', {
    getter(this: FastifyRequest) {
      return (this as never as Record<symbol, ScopeTarget>)[kScope] ?? EMPTY_SCOPE;
    },
    setter(this: FastifyRequest, value: ScopeTarget) {
      (this as never as Record<symbol, ScopeTarget>)[kScope] = value;
    },
  });
  app.decorateRequest('scopeResolver', {
    getter(this: FastifyRequest) {
      return (this as never as Record<symbol, ScopeResolver>)[kResolver] ?? noopScopeResolver;
    },
    setter(this: FastifyRequest, value: ScopeResolver) {
      (this as never as Record<symbol, ScopeResolver>)[kResolver] = value;
    },
  });

  app.addHook('onRequest', async (request) => {
    const headerSlug = config.allowTenantHeader ? (request.headers['x-tenant-slug'] as string | undefined) : undefined;
    const resolution: HostResolution = resolveHost(
      request.headers.host,
      {
        rootDomain: config.rootDomain,
        platformSubdomains: config.platformSubdomains,
        allowHeaderOverride: config.allowTenantHeader,
      },
      headerSlug,
    );

    request.plane = resolution.plane;
    request.scopeTarget = EMPTY_SCOPE;
    request.scopeResolver = noopScopeResolver;

    if (resolution.plane !== 'tenant') return;

    try {
      const tenant = await tenants.resolve(resolution.slug);
      request.tenantContext = tenant;
      request.scopeResolver = new SqlScopeResolver(tenant.connection);
      request.scopeTarget = { tenantId: tenant.id, accountId: null, companyId: null };
    } catch (error) {
      if (error instanceof TenantNotFoundError) {
        throw notFound(`Nenhum tenant atende o endereco "${resolution.host}".`);
      }
      if (error instanceof TenantBlockedError) {
        throw new HttpError(423, 'tenant_blocked', error.message, {
          tenant: { slug: error.tenant.slug, status: error.tenant.status },
        });
      }
      throw error;
    }
  });

  // O alvo de escopo depende dos parametros da rota, que so existem apos o roteamento.
  app.addHook('preHandler', async (request) => {
    const tenant = request.tenantContext;
    request.scopeTarget = readScopeHeaders(request, tenant?.id ?? null);
  });
});

/** Garante que uma rota de plataforma nao seja servida por um subdominio de tenant e vice-versa. */
export function assertPlane(request: FastifyRequest, expected: 'control' | 'tenant' | 'any'): void {
  if (expected === 'any' || request.plane === expected) return;
  if (expected === 'control') {
    throw forbidden('Esta rota pertence ao painel da plataforma e nao e servida por subdominios de tenant.');
  }
  throw forbidden('Esta rota exige o subdominio de um tenant (ex.: acme.baseerp.com).');
}
