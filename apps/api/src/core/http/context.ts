import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AccessDecision, Principal, ScopeTarget } from '../access/engine.js';
import type { Permission } from '../access/permission.js';
import type { DatabaseConnection } from '../db/types.js';
import type { TenantContext } from '../tenancy/types.js';
import { forbidden, unauthorized } from './errors.js';

/**
 * Tudo que um handler precisa, em um objeto so. Handlers nao tocam em
 * `request.headers` nem montam conexoes: o contexto ja chega resolvido.
 */
export interface ActionContext<
  TBody = Record<string, unknown>,
  TParams = Record<string, string>,
  TQuery = Record<string, string>,
> {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;

  readonly params: TParams;
  readonly query: TQuery;
  readonly body: TBody;

  /** Lanca 401 se a rota for publica e nao houver usuario. */
  readonly principal: Principal;
  readonly maybePrincipal: Principal | null;

  /** Tenant resolvido pelo subdominio. `null` nas rotas de plataforma. */
  readonly tenant: TenantContext | null;
  /** Alvo da acao (conta/empresa) derivado dos headers e da rota. */
  readonly scope: ScopeTarget;

  /** Banco do tenant corrente. Lanca se a rota for do plano de controle. */
  readonly db: DatabaseConnection;
  /** Banco principal (plataforma). */
  readonly control: DatabaseConnection;

  /** Checagem ad-hoc dentro do handler, alem da permissao da rota. */
  can(permission: Permission, target?: Partial<ScopeTarget>): Promise<boolean>;
  /** Igual a `can`, mas lanca 403 com a explicacao da negativa. */
  require(permission: Permission, target?: Partial<ScopeTarget>): Promise<void>;
  /** Decisao completa, com o "porque" - usada pelo explicador de acesso. */
  explain(permission: Permission, target?: Partial<ScopeTarget>): Promise<AccessDecision>;

  audit(action: string, details?: Record<string, unknown>): Promise<void>;
}

/** Contexto sem refinamento de body/params/query - use em servicos e helpers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionContext = ActionContext<any, any, any>;

export interface ActionContextInit {
  request: FastifyRequest;
  reply: FastifyReply;
  principal: Principal | null;
  tenant: TenantContext | null;
  scope: ScopeTarget;
  control: DatabaseConnection;
  can: (permission: Permission, target?: Partial<ScopeTarget>) => Promise<boolean>;
  explain: (permission: Permission, target?: Partial<ScopeTarget>) => Promise<AccessDecision>;
  audit: (action: string, details?: Record<string, unknown>) => Promise<void>;
}

export function createActionContext(init: ActionContextInit): ActionContext {
  const ctx: ActionContext = {
    request: init.request,
    reply: init.reply,
    params: (init.request.params ?? {}) as Record<string, string>,
    query: (init.request.query ?? {}) as Record<string, string>,
    body: (init.request.body ?? {}) as Record<string, unknown>,

    get principal() {
      if (!init.principal) throw unauthorized();
      return init.principal;
    },
    maybePrincipal: init.principal,

    tenant: init.tenant,
    scope: init.scope,

    get db() {
      if (!init.tenant) {
        throw new Error('Rota do plano de controle nao possui banco de tenant. Use ctx.control.');
      }
      return init.tenant.connection;
    },
    control: init.control,

    can: init.can,
    explain: init.explain,
    async require(permission, target) {
      const decision = await init.explain(permission, target);
      if (!decision.allowed) {
        throw forbidden(decision.message, { permission, reason: decision.reason });
      }
    },
    audit: init.audit,
  };
  return ctx;
}
