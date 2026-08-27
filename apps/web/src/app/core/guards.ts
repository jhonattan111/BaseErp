import { inject } from '@angular/core';
import { Router, UrlTree, type CanActivateFn, type RouterStateSnapshot } from '@angular/router';
import { SessionStore } from './session.store';

/**
 * Garante sessao e perfil carregado.
 *
 * Apos um reload a pagina volta com o token no localStorage mas sem as
 * permissoes: elas sao recarregadas aqui, antes da primeira tela abrir.
 */
async function ensureSession(
  store: SessionStore,
  router: Router,
  state: RouterStateSnapshot,
): Promise<true | UrlTree> {
  if (!store.isAuthenticated()) {
    return router.createUrlTree(['/login'], { queryParams: { redirect: state.url } });
  }

  if (!store.me()) {
    try {
      await store.refreshProfile();
    } catch {
      store.setSession(null);
      return router.createUrlTree(['/login']);
    }
  }

  return true;
}

export const authGuard: CanActivateFn = (_route, state) =>
  ensureSession(inject(SessionStore), inject(Router), state);

/**
 * Exige uma permissao para entrar na rota.
 *
 * Convive com a checagem do back-end: aqui e para nao levar o usuario a uma
 * tela que so mostraria 403.
 */
export const permissionGuard = (...permissions: string[]): CanActivateFn => {
  return async (_route, state) => {
    const store = inject(SessionStore);
    const router = inject(Router);

    const session = await ensureSession(store, router, state);
    if (session !== true) return session;

    if (store.canAny(...permissions)) return true;
    return router.createUrlTree(['/negado'], { queryParams: { permission: permissions.join(', ') } });
  };
};

/** Impede abrir o painel do tenant no host da plataforma e vice-versa. */
export const planeGuard = (expected: 'control' | 'tenant'): CanActivateFn => {
  return () => {
    const store = inject(SessionStore);
    const router = inject(Router);
    return store.plane === expected ? true : router.createUrlTree(['/']);
  };
};

/** Redireciona quem ja esta logado para longe da tela de login. */
export const guestGuard: CanActivateFn = () => {
  const store = inject(SessionStore);
  const router = inject(Router);
  return store.isAuthenticated() ? router.createUrlTree(['/']) : true;
};
