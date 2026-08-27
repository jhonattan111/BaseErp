import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { SelectModule } from '@fundamental-ngx/core/select';
import { TitleModule } from '@fundamental-ngx/core/title';
import { firstValueFrom } from 'rxjs';
import { Api, ApiFailure } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { dateTime, statusLabel } from '../../core/format';
import type { AccessLevel, Account, Company, Role, TenantUser } from '../../core/models';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'app-users',
  imports: [
    FormsModule,
    ButtonModule,
    CanDirective,
    FormModule,
    IconModule,
    MessageStripModule,
    SelectModule,
    TitleModule,
  ],
  styleUrl: '../../shared/page.scss',
  templateUrl: './users.html',
})
export class UsersPage {
  private readonly api = inject(Api);
  readonly store = inject(SessionStore);

  readonly dateTime = dateTime;
  readonly statusLabel = statusLabel;

  readonly users = signal<TenantUser[]>([]);
  readonly roles = signal<Role[]>([]);
  readonly accounts = signal<Account[]>([]);
  readonly companies = signal<Company[]>([]);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly loading = signal(true);

  readonly creating = signal(false);
  readonly newUser = signal({ name: '', email: '', password: '' });

  /** Formulario de concessao aberto para um usuario especifico. */
  readonly grantingFor = signal<TenantUser | null>(null);
  readonly grant = signal({ roleId: '', level: 'company' as AccessLevel, scopeId: '' });

  readonly selectedRole = computed(() => this.roles().find((role) => role.id === this.grant().roleId) ?? null);

  /** Escopos possiveis mudam conforme o nivel escolhido. */
  readonly scopeOptions = computed(() => {
    const level = this.grant().level;
    if (level === 'account') return this.accounts().map((a) => ({ id: a.id, name: a.name }));
    if (level === 'company') return this.companies().map((c) => ({ id: c.id, name: c.name }));
    return [];
  });

  constructor() {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<{ users: TenantUser[] }>('/api/access/users').subscribe({
      next: (data) => {
        this.users.set(data.users);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });

    this.api.get<{ roles: Role[] }>('/api/access/roles').subscribe({
      next: (data) => this.roles.set(data.roles),
      error: () => this.roles.set([]),
    });
    this.api.get<{ accounts: Account[] }>('/api/org/accounts').subscribe({
      next: (data) => this.accounts.set(data.accounts),
      error: () => this.accounts.set([]),
    });
    this.api.get<{ companies: Company[] }>('/api/org/companies').subscribe({
      next: (data) => this.companies.set(data.companies),
      error: () => this.companies.set([]),
    });
  }

  patchUser(part: Partial<{ name: string; email: string; password: string }>): void {
    this.newUser.set({ ...this.newUser(), ...part });
  }

  patchGrant(part: Partial<{ roleId: string; level: AccessLevel; scopeId: string }>): void {
    this.grant.set({ ...this.grant(), ...part });
  }

  openGrant(user: TenantUser): void {
    this.grantingFor.set(user);
    this.grant.set({ roleId: '', level: 'company', scopeId: '' });
    this.error.set(null);
  }

  async createUser(): Promise<void> {
    const draft = this.newUser();
    await this.act(
      () => firstValueFrom(this.api.post('/api/access/users', draft)),
      `Usuario ${draft.email} criado. Ele ainda nao enxerga nada: conceda acesso.`,
    );
    this.newUser.set({ name: '', email: '', password: '' });
    this.creating.set(false);
  }

  async saveGrant(): Promise<void> {
    const user = this.grantingFor();
    const draft = this.grant();
    if (!user || !draft.roleId) {
      this.error.set('Escolha a role.');
      return;
    }
    const ok = await this.act(
      () =>
        firstValueFrom(
          this.api.post('/api/access/grants', {
            userId: user.id,
            roleId: draft.roleId,
            level: draft.level,
            scopeId: draft.level === 'tenant' ? null : draft.scopeId || null,
          }),
        ),
      'Acesso concedido.',
    );
    if (ok) this.grantingFor.set(null);
  }

  async revokeGrant(grantId: string): Promise<void> {
    await this.act(() => firstValueFrom(this.api.delete(`/api/access/grants/${grantId}`)), 'Concessao revogada.');
  }

  /**
   * As negativas do back-end aparecem aqui sem traducao: e nelas que as
   * guardas contra escalada de privilegio ficam visiveis.
   */
  private async act(operation: () => Promise<unknown>, success: string): Promise<boolean> {
    this.error.set(null);
    this.notice.set(null);
    try {
      await operation();
      this.notice.set(success);
      this.reload();
      return true;
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha inesperada.');
      return false;
    }
  }
}
