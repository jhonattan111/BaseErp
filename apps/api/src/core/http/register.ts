import '@fastify/swagger';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authorize, type ScopeTarget } from '../access/engine.js';
import type { PermissionDescriptor } from '../access/permission.js';
import type { Runtime } from '../runtime.js';
import { authenticateRequest } from './authenticate.js';
import { createActionContext } from './context.js';
import {
  getControllers,
  joinPath,
  type ActionHandler,
  type ActionMetadata,
  type ControllerMetadata,
} from './controller.js';
import { badRequest, forbidden, unauthorized } from './errors.js';
import { assertPlane } from './pipeline.js';

/** Catalogo derivado do codigo: e a fonte de verdade das permissoes do produto. */
export function buildPermissionCatalog(): PermissionDescriptor[] {
  const catalog: PermissionDescriptor[] = [];
  const seen = new Set<string>();

  for (const controller of getControllers()) {
    for (const action of controller.actions) {
      if (!action.permission || seen.has(action.permission)) continue;
      seen.add(action.permission);
      catalog.push({
        permission: action.permission,
        resource: controller.resource,
        action: action.resolvedAction,
        description: action.summary ?? `${action.method} ${joinPath(controller.prefix, action.path)}`,
        minLevel: action.minLevel ?? controller.minLevel ?? 'company',
        plane: controller.plane,
        method: action.method,
        path: joinPath(controller.prefix, action.path),
      });
    }
  }

  return catalog.sort((a, b) => a.permission.localeCompare(b.permission));
}

function mergeScope(base: ScopeTarget, override?: Partial<ScopeTarget>): ScopeTarget {
  if (!override) return base;
  return {
    tenantId: override.tenantId ?? base.tenantId,
    accountId: override.accountId ?? base.accountId,
    companyId: override.companyId ?? base.companyId,
  };
}

async function writeAudit(
  runtime: Runtime,
  request: FastifyRequest,
  entry: { action: string; permission?: string | null; outcome: string; payload?: Record<string, unknown> },
): Promise<void> {
  const tenant = request.tenantContext;
  if (!tenant) return; // o plano de controle usa `tenant_events`, escrito pelos proprios servicos
  try {
    const { newId } = await import('../security/crypto.js');
    await tenant.connection.execute(
      `INSERT INTO audit_log
         (id, actor_id, actor_email, action, permission, scope_level, scope_id, outcome, payload, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        request.principal?.id ?? null,
        request.principal?.email ?? null,
        entry.action,
        entry.permission ?? null,
        request.scopeTarget.companyId ? 'company' : request.scopeTarget.accountId ? 'account' : 'tenant',
        request.scopeTarget.companyId ?? request.scopeTarget.accountId ?? null,
        entry.outcome,
        entry.payload ? JSON.stringify(entry.payload) : null,
        request.ip ?? null,
        new Date().toISOString(),
      ],
    );
  } catch (error) {
    runtime.log.warn({ err: error }, 'falha ao gravar audit_log');
  }
}

function buildHandler(
  app: FastifyInstance,
  controller: ControllerMetadata,
  action: ActionMetadata,
  handler: ActionHandler,
) {
  const runtime = app.runtime;
  const routeId = `${controller.resource}.${action.resolvedAction}`;

  return async function routeHandler(request: FastifyRequest, reply: FastifyReply) {
    assertPlane(request, controller.plane);

    if (!action.public) {
      const principal = await authenticateRequest(app, request);
      if (!principal) throw unauthorized();
      request.principal = principal;
    }

    if (action.requiresCompany && !request.scopeTarget.companyId) {
      throw badRequest('Informe a empresa alvo no header x-company-id (ou no parametro :companyId da rota).');
    }

    const explain = async (permission: string, target?: Partial<ScopeTarget>) =>
      authorize({
        principal: request.principal!,
        permission,
        target: mergeScope(request.scopeTarget, target),
        resolver: request.scopeResolver,
        minLevel: action.minLevel ?? controller.minLevel,
      });

    if (action.permission) {
      const decision = await explain(action.permission);
      if (!decision.allowed) {
        await writeAudit(runtime, request, {
          action: routeId,
          permission: action.permission,
          outcome: 'denied',
          payload: { reason: decision.reason },
        });
        throw forbidden(decision.message, {
          permission: action.permission,
          reason: decision.reason,
          scope: request.scopeTarget,
        });
      }
      request.log.debug(
        { permission: action.permission, via: decision.via },
        'acesso autorizado',
      );
    }

    const ctx = createActionContext({
      request,
      reply,
      principal: request.principal,
      tenant: request.tenantContext,
      scope: request.scopeTarget,
      control: runtime.control,
      can: async (permission, target) => (await explain(permission, target)).allowed,
      explain,
      audit: (auditAction, payload) =>
        writeAudit(runtime, request, {
          action: auditAction,
          permission: action.permission,
          outcome: 'allowed',
          payload,
        }),
    });

    const result = await handler.call(instanceOf(controller), ctx);

    if (reply.sent) return reply;
    if (result === undefined || result === null) return reply.code(action.successStatus ?? 204).send();
    return reply.code(action.successStatus ?? 200).send(result);
  };
}

const instances = new WeakMap<ControllerMetadata['target'], object>();

function instanceOf(controller: ControllerMetadata): object {
  let instance = instances.get(controller.target);
  if (!instance) {
    instance = new controller.target();
    instances.set(controller.target, instance);
  }
  return instance;
}

export function registerControllers(app: FastifyInstance): void {
  for (const controller of getControllers()) {
    const instance = instanceOf(controller) as Record<string, ActionHandler>;

    for (const action of controller.actions) {
      const handler = instance[action.handlerName];
      if (typeof handler !== 'function') {
        throw new Error(`Controller ${controller.title}: metodo "${action.handlerName}" nao encontrado.`);
      }

      const url = joinPath(controller.prefix, action.path);
      app.route({
        method: action.method,
        url,
        schema: {
          tags: [...(controller.tags ?? [controller.title])],
          summary: action.summary ?? `${action.method} ${url}`,
          description: [
            action.description,
            action.permission ? `Permissao exigida: \`${action.permission}\`` : 'Rota aberta.',
            `Plano: ${controller.plane === 'control' ? 'plataforma' : 'tenant (subdominio)'}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
          ...(action.schema ?? {}),
        },
        handler: buildHandler(app, controller, action, handler),
      });

      app.log.debug(
        `${action.method.padEnd(6)} ${url.padEnd(46)} ${action.permission ?? '(aberta)'}`,
      );
    }
  }
}
