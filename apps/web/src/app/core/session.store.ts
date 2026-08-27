import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Api } from './api';
import { HOST_INFO } from './plane';
import type { AccessLevel, ContextCompany, Me, Session, WorkContext } from './models';

const SESSION_KEY = 'baseerp.session';
const COMPANY_KEY = 'baseerp.company';

function storageKey(base: string): string {
  // Cada tenant tem a propria sessao no mesmo navegador.
  return `${base}.${HOST_INFO.slug ?? 'platform'}`;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* modo privado, cota cheia: seguir sem persistir */
  }
}

/**
 * Estado de sessao do usuario.
 *
 * O ponto importante para o showroom: `permissions` NAO e inventado pelo
 * front. Vem de `GET /api/auth/me`, ja resolvido pelo motor do back-end para
 * o escopo atual. Trocar de empresa recarrega essa lista - por isso o menu
 * muda quando voce muda de contexto.
 */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(Api);

  readonly session = signal<Session | null>(read<Session>(storageKey(SESSION_KEY)));
  readonly me = signal<Me | null>(null);
  readonly context = signal<WorkContext | null>(null);
  readonly companyId = signal<string | null>(localStorage.getItem(storageKey(COMPANY_KEY)));
  readonly loading = signal(false);

  readonly plane = HOST_INFO.plane;
  readonly tenantSlug = HOST_INFO.slug;

  readonly isAuthenticated = computed(() => this.session() !== null);
  readonly user = computed(() => this.session()?.user ?? null);
  readonly permissions = computed(() => new Set(this.me()?.permissions ?? []));
  readonly level = computed<AccessLevel | null>(() => this.me()?.highestLevel ?? null);

  readonly companies = computed<ContextCompany[]>(
    () => this.context()?.accounts.flatMap((account) => account.companies) ?? [],
  );

  readonly company = computed<ContextCompany | null>(() => {
    const id = this.companyId();
    return this.companies().find((company) => company.id === id) ?? null;
  });

  /** Verdadeiro quando o usuario alcanca mais de uma empresa - liga o seletor. */
  readonly canSwitchCompany = computed(() => this.companies().length > 1);

  accessToken(): string | null {
    return this.session()?.accessToken ?? null;
  }

  async login(email: string, password: string): Promise<void> {
    const session = await firstValueFrom(this.api.post<Session>('/api/auth/login', { email, password }));
    this.setSession(session);
    await this.refreshProfile();
  }

  setSession(session: Session | null): void {
    this.session.set(session);
    write(storageKey(SESSION_KEY), session);
    if (!session) {
      this.me.set(null);
      this.context.set(null);
    }
  }

  async logout(): Promise<void> {
    const refreshToken = this.session()?.refreshToken;
    this.setSession(null);
    this.selectCompany(null);
    if (refreshToken) {
      await firstValueFrom(this.api.post('/api/auth/logout', { refreshToken })).catch(() => undefined);
    }
  }

  /** Recarrega permissoes efetivas e o contexto de trabalho. */
  async refreshProfile(): Promise<void> {
    if (!this.session()) return;
    this.loading.set(true);
    try {
      const me = await firstValueFrom(this.api.get<Me>('/api/auth/me'));
      this.me.set(me);

      if (this.plane === 'tenant') {
        const context = await firstValueFrom(this.api.get<WorkContext>('/api/org/context'));
        this.context.set(context);

        // Sem empresa escolhida (ou com uma que o usuario perdeu), assume a primeira.
        const current = this.companyId();
        const available = context.accounts.flatMap((account) => account.companies);
        if (!current || !available.some((company) => company.id === current)) {
          this.selectCompany(available[0]?.id ?? null);
        }
        // As permissoes dependem da empresa em contexto: recarrega ja com ela.
        if (this.companyId() && this.companyId() !== me.scope.companyId) {
          this.me.set(await firstValueFrom(this.api.get<Me>('/api/auth/me')));
        }
      }
    } finally {
      this.loading.set(false);
    }
  }

  selectCompany(companyId: string | null): void {
    this.companyId.set(companyId);
    if (companyId) localStorage.setItem(storageKey(COMPANY_KEY), companyId);
    else localStorage.removeItem(storageKey(COMPANY_KEY));
  }

  async switchCompany(companyId: string): Promise<void> {
    this.selectCompany(companyId);
    // Trocar de empresa muda o que o usuario pode: as permissoes vem de novo.
    this.me.set(await firstValueFrom(this.api.get<Me>('/api/auth/me')));
  }

  /**
   * Casa uma permissao contra as efetivas, com suporte a curinga na consulta:
   * `can('finance.*')` responde "pode alguma coisa no financeiro?".
   */
  can(permission: string): boolean {
    const permissions = this.permissions();
    if (permission.endsWith('.*')) {
      const prefix = permission.slice(0, -1);
      for (const granted of permissions) if (granted.startsWith(prefix)) return true;
      return false;
    }
    return permissions.has(permission);
  }

  canAny(...permissions: string[]): boolean {
    return permissions.some((permission) => this.can(permission));
  }
}
