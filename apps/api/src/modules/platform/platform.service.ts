import type { AnyActionContext } from '../../core/http/context.js';
import { repository } from '../../core/model/repository.js';
import { tenantEvents } from '../../db/control/entities.js';

/**
 * Todo ato da plataforma sobre um tenant vira evento.
 *
 * A auditoria do tenant fica no banco do tenant (`audit_log`); a auditoria da
 * plataforma fica no banco de controle. Sao trilhas separadas de proposito:
 * o cliente nao ve o que a operacao faz, e a operacao nao precisa entrar no
 * banco do cliente para saber o que aconteceu.
 */
export async function recordTenantEvent(
  ctx: AnyActionContext,
  tenantId: string | null,
  type: string,
  summary: string,
  payload?: Record<string, unknown>,
): Promise<void> {
  await repository(ctx.control, tenantEvents).insert({
    tenant_id: tenantId,
    type,
    actor_email: ctx.principal.email,
    summary: summary.slice(0, 300),
    payload: payload ?? null,
  });
}
