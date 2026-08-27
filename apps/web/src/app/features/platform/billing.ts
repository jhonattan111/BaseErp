import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { firstValueFrom } from 'rxjs';
import { Api, ApiFailure } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { date, money, statusLabel } from '../../core/format';
import type { Invoice } from '../../core/models';

interface BillingResponse {
  invoices: Invoice[];
  summary: { status: string; amount: number; quantity: number }[];
}

interface DunningResult {
  dryRun: boolean;
  graceDays: number;
  markedOverdue: number;
  suspended: string[];
}

@Component({
  selector: 'app-billing',
  imports: [FormsModule, ButtonModule, CanDirective, FormModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './billing.html',
})
export class BillingPage {
  private readonly api = inject(Api);

  readonly date = date;
  readonly money = money;
  readonly statusLabel = statusLabel;

  readonly data = signal<BillingResponse | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly loading = signal(true);
  readonly graceDays = signal(10);

  constructor() {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<BillingResponse>('/api/platform/billing').subscribe({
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

  async markPaid(invoice: Invoice): Promise<void> {
    try {
      await firstValueFrom(this.api.put(`/api/platform/billing/${invoice.id}`, { status: 'paid' }));
      this.notice.set(`Fatura ${invoice.reference} marcada como paga.`);
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao atualizar.');
    }
  }

  /** `dryRun` mostra o efeito da regua antes de suspender ninguem. */
  async runDunning(dryRun: boolean): Promise<void> {
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await firstValueFrom(
        this.api.post<DunningResult>('/api/platform/billing/run-dunning', {
          graceDays: this.graceDays(),
          dryRun,
        }),
      );
      this.notice.set(
        dryRun
          ? `Simulacao: ${result.markedOverdue} fatura(s) vencida(s) e ${result.suspended.length} tenant(s) seriam suspensos (${result.suspended.join(', ') || 'nenhum'}).`
          : `Regua executada: ${result.markedOverdue} fatura(s) marcada(s) e ${result.suspended.length} tenant(s) suspenso(s).`,
      );
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao executar a regua.');
    }
  }
}
