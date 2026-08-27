import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { SessionStore } from './session.store';
import type { Session } from './models';

const PUBLIC_PATHS = ['/api/auth/login', '/api/auth/refresh', '/api/meta/health'];

let refreshing: Promise<Session | null> | null = null;

/**
 * Anexa o token e a empresa em contexto a toda chamada.
 *
 * O `x-company-id` e o que faz o back-end saber sobre qual empresa a acao
 * incide - e, portanto, qual concessao vale. Sem ele as rotas marcadas com
 * `requiresCompany` recusam a requisicao.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const store = inject(SessionStore);
  const router = inject(Router);

  if (!request.url.startsWith('/api')) return next(request);

  const isPublic = PUBLIC_PATHS.some((path) => request.url.startsWith(path));
  const token = store.accessToken();
  const companyId = store.companyId();

  const withAuth = request.clone({
    setHeaders: {
      ...(token && !isPublic ? { Authorization: `Bearer ${token}` } : {}),
      ...(companyId ? { 'x-company-id': companyId } : {}),
    },
  });

  return next(withAuth).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status !== 401 || isPublic || !store.session()) {
        return throwError(() => error);
      }

      // Um refresh por vez: varias chamadas em paralelo nao podem rotacionar
      // o mesmo token, ou o back-end trata como reuso e revoga a sessao.
      refreshing ??= renew(store).finally(() => {
        refreshing = null;
      });

      return from(refreshing).pipe(
        switchMap((session) => {
          if (!session) {
            store.setSession(null);
            void router.navigate(['/login']);
            return throwError(() => error);
          }
          return next(
            request.clone({
              setHeaders: {
                Authorization: `Bearer ${session.accessToken}`,
                ...(companyId ? { 'x-company-id': companyId } : {}),
              },
            }),
          );
        }),
      );
    }),
  );
};

async function renew(store: SessionStore): Promise<Session | null> {
  const current = store.session();
  if (!current) return null;

  try {
    const response = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    });
    if (!response.ok) return null;

    const tokens = (await response.json()) as Pick<
      Session,
      'accessToken' | 'refreshToken' | 'expiresIn' | 'refreshExpiresAt'
    >;
    const session: Session = { ...current, ...tokens };
    store.setSession(session);
    return session;
  } catch {
    return null;
  }
}
