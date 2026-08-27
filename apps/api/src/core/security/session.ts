import { platformSessions } from '../../db/control/entities.js';
import { sessions as tenantSessions } from '../../db/tenant/entities.js';
import type { AnyEntity } from '../model/entity.js';
import { repository } from '../model/repository.js';
import type { DatabaseConnection } from '../db/types.js';
import { newId, newToken, sha256 } from './crypto.js';

/**
 * Sessoes de refresh, com rotacao.
 *
 * O access token e curto e stateless (JWT). O refresh token e longo, opaco e
 * fica no banco apenas como hash - se o banco vazar, os tokens nao servem.
 * Cada uso rotaciona o token: reapresentar um token ja rotacionado revoga a
 * sessao inteira, porque isso so acontece quando alguem copiou o token.
 */

export type SessionScope = 'tenant' | 'platform';

const ENTITIES: Record<SessionScope, AnyEntity> = {
  tenant: tenantSessions,
  platform: platformSessions,
};

interface SessionRow {
  id: string;
  user_id: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface IssuedSession {
  readonly sessionId: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
}

export async function createSession(
  connection: DatabaseConnection,
  scope: SessionScope,
  input: { userId: string; ttlSeconds: number; userAgent?: string | null; ip?: string | null },
): Promise<IssuedSession> {
  const repo = repository(connection, ENTITIES[scope]);
  const sessionId = newId();
  const refreshToken = newToken(48);
  const expiresAt = new Date(Date.now() + input.ttlSeconds * 1000).toISOString();

  await repo.insert({
    id: sessionId,
    user_id: input.userId,
    refresh_token_hash: sha256(refreshToken),
    expires_at: expiresAt,
    revoked_at: null,
    user_agent: input.userAgent?.slice(0, 300) ?? null,
    ip: input.ip ?? null,
  });

  return { sessionId, refreshToken, expiresAt };
}

export interface RotationResult {
  readonly ok: boolean;
  readonly reason?: 'unknown' | 'revoked' | 'expired';
  readonly userId?: string;
  readonly session?: IssuedSession;
}

export async function rotateSession(
  connection: DatabaseConnection,
  scope: SessionScope,
  refreshToken: string,
  ttlSeconds: number,
): Promise<RotationResult> {
  const repo = repository(connection, ENTITIES[scope]);
  const row = (await repo.findOne({ refresh_token_hash: sha256(refreshToken) })) as SessionRow | null;

  if (!row) return { ok: false, reason: 'unknown' };
  if (row.revoked_at) {
    await revokeAllForUser(connection, scope, row.user_id);
    return { ok: false, reason: 'revoked' };
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) return { ok: false, reason: 'expired' };

  await repo.update(row.id, { revoked_at: new Date().toISOString() });
  const session = await createSession(connection, scope, { userId: row.user_id, ttlSeconds });
  return { ok: true, userId: row.user_id, session };
}

export async function revokeSession(
  connection: DatabaseConnection,
  scope: SessionScope,
  refreshToken: string,
): Promise<void> {
  await repository(connection, ENTITIES[scope]).updateWhere(
    { refresh_token_hash: sha256(refreshToken), revoked_at: null },
    { revoked_at: new Date().toISOString() },
  );
}

export async function revokeAllForUser(
  connection: DatabaseConnection,
  scope: SessionScope,
  userId: string,
): Promise<number> {
  return repository(connection, ENTITIES[scope]).updateWhere(
    { user_id: userId, revoked_at: null },
    { revoked_at: new Date().toISOString() },
  );
}

export async function purgeExpiredSessions(connection: DatabaseConnection, scope: SessionScope): Promise<number> {
  return repository(connection, ENTITIES[scope]).deleteWhere({
    expires_at: { lt: new Date().toISOString() },
  });
}
