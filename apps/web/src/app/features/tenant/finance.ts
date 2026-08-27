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
import { date, isOverdue, money, statusLabel } from '../../core/format';
import type { FinanceEntry, FinanceList } from '../../core/models';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'app-finance',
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
  templateUrl: './finance.html',
})
export class FinancePage {
  private readonly api = inject(Api);
  readonly store = inject(SessionStore);

  readonly money = money;
  readonly date = date;
  readonly statusLabel = statusLabel;
  readonly isOverdue = isOverdue;

  readonly data = signal<FinanceList | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly kind = signal<string>('');
  readonly status = signal<string>('open');
  readonly creating = signal(false);

  readonly draft = signal({ kind: 'receivable', description: '', counterparty: '', amount: 0, dueDate: '' });

  readonly companyName = computed(() => this.store.company()?.name ?? 'empresa atual');

  constructor() {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api
      .get<FinanceList>('/api/finance', { kind: this.kind(), status: this.status(), pageSize: 100 })
      .subscribe({
        next: (data) => {
          this.data.set(data);
          this.loading.set(false);
        },
        error: (failure: ApiFailure) => {
          this.error.set(failure.message);
          this.loading.set(false);
        },
      });
  }

  setKind(value: string): void {
    this.kind.set(value);
    this.reload();
  }

  setStatus(value: string): void {
    this.status.set(value);
    this.reload();
  }

  patch(part: Partial<ReturnType<FinancePage['draft']>>): void {
    this.draft.set({ ...this.draft(), ...part });
  }

  async settle(entry: FinanceEntry): Promise<void> {
    await this.act(() => firstValueFrom(this.api.post(`/api/finance/${entry.id}/settle`, {})), 'Lancamento baixado.');
  }

  async remove(entry: FinanceEntry): Promise<void> {
    await this.act(() => firstValueFrom(this.api.delete(`/api/finance/${entry.id}`)), 'Lancamento removido.');
  }

  async create(): Promise<void> {
    const draft = this.draft();
    if (!draft.description.trim() || !draft.amount || !draft.dueDate) {
      this.error.set('Preencha descricao, valor e vencimento.');
      return;
    }
    await this.act(
      () =>
        firstValueFrom(
          this.api.post('/api/finance', {
            kind: draft.kind,
            description: draft.description,
            counterparty: draft.counterparty || null,
            amount: Number(draft.amount),
            dueDate: new Date(draft.dueDate).toISOString(),
          }),
        ),
      'Lancamento criado.',
    );
    this.draft.set({ kind: 'receivable', description: '', counterparty: '', amount: 0, dueDate: '' });
    this.creating.set(false);
  }

  /**
   * Toda acao passa por aqui para que a negativa do back-end apareca na tela
   * com o texto original - e o que torna a regra de acesso observavel.
   */
  private async act(operation: () => Promise<unknown>, success: string): Promise<void> {
    this.error.set(null);
    this.notice.set(null);
    try {
      await operation();
      this.notice.set(success);
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha inesperada.');
    }
  }
}
