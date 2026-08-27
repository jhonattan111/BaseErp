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
import type { AccessMatrix, Explanation, PermissionCatalog, TenantUser } from '../../core/models';
import { SessionStore } from '../../core/session.store';

/**
 * O explicador de acesso, com cara de tela.
 *
 * Responde as duas perguntas que o suporte de um ERP multi-tenant mais recebe:
 * "por que o fulano nao consegue?" e "onde exatamente ele consegue?".
 */
@Component({
  selector: 'app-access-explorer',
  imports: [FormsModule, ButtonModule, FormModule, IconModule, MessageStripModule, SelectModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './access-explorer.html',
})
export class AccessExplorer {
  private readonly api = inject(Api);
  readonly store = inject(SessionStore);

  readonly catalog = signal<PermissionCatalog | null>(null);
  readonly users = signal<TenantUser[]>([]);
  readonly matrix = signal<AccessMatrix | null>(null);
  readonly explanation = signal<Explanation | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  readonly permission = signal('finance.settle');
  readonly userId = signal('');
  readonly companyId = signal('');

  readonly permissions = computed(() =>
    (this.catalog()?.resources ?? []).flatMap((resource) => resource.actions.map((action) => action.permission)),
  );

  /** Quem pode inspecionar outros usuarios ganha o seletor; os demais veem so a si. */
  readonly canInspectOthers = computed(() => this.store.can('access.users.view'));

  constructor() {
    this.api.get<PermissionCatalog>('/api/meta/permissions').subscribe({
      next: (catalog) => this.catalog.set(catalog),
      error: () => this.catalog.set(null),
    });

    if (this.store.can('access.users.view')) {
      this.api.get<{ users: TenantUser[] }>('/api/access/users').subscribe({
        next: (data) => this.users.set(data.users),
        error: () => this.users.set([]),
      });
    }

    this.companyId.set(this.store.companyId() ?? '');
    void this.explain();
  }

  async explain(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await firstValueFrom(
        this.api.post<Explanation>('/api/access/explain', {
          permission: this.permission(),
          userId: this.userId() || undefined,
          companyId: this.companyId() || undefined,
        }),
      );
      this.explanation.set(result);
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao consultar.');
      this.explanation.set(null);
    } finally {
      this.busy.set(false);
    }
  }

  async loadMatrix(resource: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await firstValueFrom(
        this.api.get<AccessMatrix>('/api/access/matrix', {
          resource,
          userId: this.userId() || undefined,
        }),
      );
      this.matrix.set(result);
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao montar a matriz.');
      this.matrix.set(null);
    } finally {
      this.busy.set(false);
    }
  }
}
