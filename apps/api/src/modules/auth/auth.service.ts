import type { FastifyInstance, FastifyRequest } from 'fastify';
import { effectivePermissions, highestLevel, type Principal, type ScopeTarget } from '../../core/access/engine.js';
import { LEVEL_LABEL, type AccessLevel } from '../../core/access/levels.js';
import { loadPlatformPrincipal, loadTenantPrincipal } from '../../core/access/repository.js';
import type { DatabaseConnection } from '../../core/db/types.js';
import type { TokenPayload } from '../../core/http/authenticate.js';
import { badRequest, tooManyRequests, unauthorized } from '../../core/http/errors.js';
import type { AnyEntity } from '../../core/model/entity.js';
import { repository } from '../../core/model/repository.js';
import { verifyPassword } from '../../core/security/crypto.js';
import { createSession, revokeSession, rotateSession, type SessionScope } from '../../core/security/session.js';
import { platformUsers } from '../../db/control/entities.js';
import { users as tenantUsers } from '../../db/tenant/entities.js';

interface UserAuthRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  status: string;
}

export interface AuthTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly refreshToken: string;
  readonly refreshExpiresAt: string;
}

export interface AuthenticatedUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly kind: 'platform' | 'tenant';
  readonly highestLevel: AccessLevel | null;
  readonly highestLevelLabel: string | null;
}

export interface LoginResult extends AuthTokens {
  readonly user: AuthenticatedUser;
  readonly tenant: { id: string; slug: string; name: string; status: string; plan: string } | null;
}

/* ---------------------------------------------------------------- *
 * Freio simples de forca bruta, em memoria.
 * Em producao isso vira Redis; aqui o objetivo e mostrar o ponto do
 * fluxo em que a protecao entra.
 * ---------------------------------------------------------------- */
const attempts = new Map<string, { count: number; firstAt: number }>();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 5 * 60 * 1000;

function assertNotThrottled(key: string): void {
  const entry = attempts.get(key);
  if (!entry) return;
  if (Date.now() - entry.firstAt > WINDOW_MS) {
    attempts.delete(key);
    return;
  }
  if (entry.count >= MAX_ATTEMPTS) {
    throw tooManyRequests('Muitas tentativas de login. Tente novamente em alguns minutos.');
  }
}

function registerFailure(key: string): void {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.firstAt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAt: Date.now() });
    return;
  }
  entry.count += 1;
}

function signAccessToken(app: FastifyInstance, payload: TokenPayload): string {
  return app.jwt.sign(payload, { expiresIn: app.runtime.config.accessTokenTtlSeconds });
}

/** O mesmo endpoint serve os dois planos: o host ja disse qual banco usar. */
interface Plane {
  readonly scope: SessionScope;
  readonly entity: AnyEntity;
  readonly kind: 'platform' | 'tenant';
  readonly connection: DatabaseConnection;
}

function planeOf(app: FastifyInstance, request: FastifyRequest): Plane {
  return request.tenantContext
    ? {
        scope: 'tenant',
        entity: tenantUsers,
        kind: 'tenant',
        connection: request.tenantContext.connection,
      }
    : {
        scope: 'platform',
        entity: platformUsers,
        kind: 'platform',
        connection: app.runtime.control,
      };
}

export async function login(
  app: FastifyInstance,
  request: FastifyRequest,
  input: { email?: string; password?: string },
): Promise<LoginResult> {
  const email = String(input.email ?? '').trim().toLowerCase();
  const password = String(input.password ?? '');
  if (email === '' || password === '') throw badRequest('Informe email e senha.');

  const plane = planeOf(app, request);
  const repo = repository(plane.connection, plane.entity);
  const throttleKey = `${request.tenantContext?.id ?? 'platform'}:${email}`;
  assertNotThrottled(throttleKey);

  const row = (await repo.findOne({ email })) as UserAuthRow | null;

  // Mesma mensagem para usuario inexistente e senha errada: nao entrega quem existe.
  const invalid = unauthorized('Email ou senha invalidos.');
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    registerFailure(throttleKey);
    throw invalid;
  }
  if (row.status !== 'active') {
    throw unauthorized('Usuario inativo. Procure o administrador da sua conta.');
  }
  attempts.delete(throttleKey);

  const session = await createSession(plane.connection, plane.scope, {
    userId: row.id,
    ttlSeconds: app.runtime.config.refreshTokenTtlSeconds,
    userAgent: request.headers['user-agent'] ?? null,
    ip: request.ip,
  });

  await repo.update(row.id, { last_login_at: new Date().toISOString() });

  const principal = request.tenantContext
    ? await loadTenantPrincipal(plane.connection, row.id, request.tenantContext.id)
    : await loadPlatformPrincipal(plane.connection, row.id);

  const accessToken = signAccessToken(app, {
    sub: row.id,
    kind: plane.kind,
    tid: request.tenantContext?.id ?? null,
    sid: session.sessionId,
    email: row.email,
  });

  const level = principal ? highestLevel(principal) : null;

  return {
    accessToken,
    expiresIn: app.runtime.config.accessTokenTtlSeconds,
    refreshToken: session.refreshToken,
    refreshExpiresAt: session.expiresAt,
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      kind: plane.kind,
      highestLevel: level,
      highestLevelLabel: level ? LEVEL_LABEL[level] : null,
    },
    tenant: request.tenantContext
      ? {
          id: request.tenantContext.id,
          slug: request.tenantContext.slug,
          name: request.tenantContext.name,
          status: request.tenantContext.status,
          plan: request.tenantContext.plan,
        }
      : null,
  };
}

export async function refresh(
  app: FastifyInstance,
  request: FastifyRequest,
  refreshToken: string | undefined,
): Promise<AuthTokens> {
  if (!refreshToken) throw badRequest('Informe o refreshToken.');
  const plane = planeOf(app, request);

  const result = await rotateSession(
    plane.connection,
    plane.scope,
    refreshToken,
    app.runtime.config.refreshTokenTtlSeconds,
  );

  if (!result.ok || !result.session || !result.userId) {
    throw unauthorized(
      result.reason === 'revoked'
        ? 'Este refresh token ja foi usado. Todas as sessoes foram encerradas por seguranca.'
        : 'Sessao expirada. Faca login novamente.',
    );
  }

  const user = (await repository(plane.connection, plane.entity).findById(result.userId)) as UserAuthRow | null;

  return {
    accessToken: signAccessToken(app, {
      sub: result.userId,
      kind: plane.kind,
      tid: request.tenantContext?.id ?? null,
      sid: result.session.sessionId,
      email: user?.email ?? '',
    }),
    expiresIn: app.runtime.config.accessTokenTtlSeconds,
    refreshToken: result.session.refreshToken,
    refreshExpiresAt: result.session.expiresAt,
  };
}

export async function logout(
  app: FastifyInstance,
  request: FastifyRequest,
  refreshToken: string | undefined,
): Promise<void> {
  if (!refreshToken) return;
  const plane = planeOf(app, request);
  await revokeSession(plane.connection, plane.scope, refreshToken);
}

/** Retrato completo do usuario para a UI montar menus e o seletor de contexto. */
export async function describePrincipal(
  principal: Principal,
  target: ScopeTarget,
  request: FastifyRequest,
  catalog: readonly string[],
): Promise<Record<string, unknown>> {
  const permissions = await effectivePermissions(principal, target, request.scopeResolver, catalog);
  const level = highestLevel(principal);

  return {
    user: {
      id: principal.id,
      name: principal.name,
      email: principal.email,
      kind: principal.kind,
    },
    tenant: request.tenantContext
      ? { id: request.tenantContext.id, slug: request.tenantContext.slug, name: request.tenantContext.name }
      : null,
    scope: target,
    highestLevel: level,
    highestLevelLabel: level ? LEVEL_LABEL[level] : null,
    grants: principal.grants.map((grant) => ({
      id: grant.id,
      level: grant.level,
      levelLabel: LEVEL_LABEL[grant.level],
      scopeId: grant.scopeId,
      role: grant.roleName,
      permissions: grant.permissions,
    })),
    permissions,
  };
}
