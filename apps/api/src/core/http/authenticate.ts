import '@fastify/jwt';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Principal } from '../access/engine.js';
import { loadPlatformPrincipal, loadTenantPrincipal } from '../access/repository.js';
import { forbidden, unauthorized } from './errors.js';

export interface TokenPayload {
  /** id do usuario */
  readonly sub: string;
  readonly kind: 'platform' | 'tenant';
  /** id do tenant que emitiu o token; null para operadores da plataforma */
  readonly tid: string | null;
  /** id da sessao de refresh que originou este access token */
  readonly sid: string;
  readonly email: string;
  /** Token de suporte emitido pela plataforma: entra no tenant sem existir como usuario nele. */
  readonly support?: boolean;
}

/**
 * Principal sintetico do acesso de suporte.
 *
 * Nao existe linha em `users` para ele. A concessao e montada em memoria, no
 * nivel `tenant`, e carrega apenas as acoes `view` do catalogo - suporte
 * enxerga, suporte nao escreve.
 */
function supportPrincipal(app: FastifyInstance, payload: TokenPayload, tenantId: string): Principal {
  const readOnly = app.runtime.catalog
    .filter((entry) => entry.action === 'view')
    .map((entry) => entry.permission);

  return {
    id: payload.sub,
    kind: 'platform',
    email: payload.email,
    name: `Suporte da plataforma (${payload.email})`,
    tenantId,
    grants: [
      {
        id: payload.sid,
        level: 'tenant',
        scopeId: null,
        roleId: 'support',
        roleName: 'Suporte da plataforma (somente leitura)',
        permissions: readOnly,
      },
    ],
  };
}

function bearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token === '' ? null : token;
}

/**
 * Traduz o token em um principal carregado do banco certo.
 *
 * Regra de ouro da multi-tenancy: um token emitido para o tenant A nunca
 * autentica no subdominio do tenant B, mesmo que o usuario exista nos dois.
 */
export async function authenticateRequest(app: FastifyInstance, request: FastifyRequest): Promise<Principal | null> {
  const token = bearer(request);
  if (!token) return null;

  let payload: TokenPayload;
  try {
    payload = app.jwt.verify<TokenPayload>(token);
  } catch {
    throw unauthorized('Token invalido ou expirado.');
  }

  if (payload.kind === 'platform') {
    if (request.plane !== 'control') {
      throw forbidden('Token da plataforma nao e aceito em subdominio de tenant.');
    }
    const principal = await loadPlatformPrincipal(app.runtime.control, payload.sub);
    if (!principal) throw unauthorized('Usuario da plataforma inativo ou removido.');
    return principal;
  }

  const tenant = request.tenantContext;
  if (!tenant) throw forbidden('Token de tenant apresentado fora de um subdominio de tenant.');
  if (payload.tid !== tenant.id) throw forbidden('Token emitido para outro tenant.');

  if (payload.support) return supportPrincipal(app, payload, tenant.id);

  const principal = await loadTenantPrincipal(tenant.connection, payload.sub, tenant.id);
  if (!principal) throw unauthorized('Usuario inativo ou removido.');
  return principal;
}
