import { JsonPipe } from '@angular/common';
import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { firstValueFrom } from 'rxjs';
import { Api, ApiFailure } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { date, dateTime, money, statusLabel } from '../../core/format';
import type { DataSource, Invoice, Tenant, TenantEvent } from '../../core/models';

interface Detail {
  tenant: Tenant;
  dataSource: DataSource | null;
  events: TenantEvent[];
  invoices: Invoice[];
}

@Component({
  selector: 'app-tenant-detail',
  imports: [
    JsonPipe,
    FormsModule,
    RouterLink,
    ButtonModule,
    CanDirective,
    FormModule,
    IconModule,
    MessageStripModule,
    TitleModule,
  ],
  styleUrl: '../../shared/page.scss',
  templateUrl: './tenant-detail.html',
})
export class TenantDetail {
  private readonly api = inject(Api);

  /** Vem do parametro de rota via withComponentInputBinding(). */
  readonly id = input.required<string>();

  readonly date = date;
  readonly dateTime = dateTime;
  readonly money = money;
  readonly statusLabel = statusLabel;

  readonly detail = signal<Detail | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly loading = signal(true);
  readonly blockReason = signal('');
  readonly supportReason = signal('');
  readonly supportToken = signal<{ accessToken: string; host: string; expiresInSeconds: number } | null>(null);

  constructor() {
    queueMicrotask(() => this.reload());
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<Detail>(`/api/platform/tenants/${this.id()}`).subscribe({
      next: (data) => {
        this.detail.set(data);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });
  }

  async block(): Promise<void> {
    await this.act(
      () => firstValueFrom(this.api.post(`/api/platform/tenants/${this.id()}/block`, { reason: this.blockReason() })),
      'Tenant bloqueado. O subdominio dele passa a responder 423 imediatamente.',
    );
    this.blockReason.set('');
  }

  async unblock(): Promise<void> {
    await this.act(
      () => firstValueFrom(this.api.post(`/api/platform/tenants/${this.id()}/unblock`, {})),
      'Acesso liberado.',
    );
  }

  async testConnection(): Promise<void> {
    await this.act(
      () => firstValueFrom(this.api.post(`/api/platform/tenants/${this.id()}/test-connection`, {})),
      'Conexao verificada.',
    );
  }

  async migrate(): Promise<void> {
    await this.act(
      () => firstValueFrom(this.api.post(`/api/platform/tenants/${this.id()}/migrate`, {})),
      'Migrations aplicadas.',
    );
  }

  async issueSupportToken(): Promise<void> {
    this.error.set(null);
    try {
      const result = await firstValueFrom(
        this.api.post<{ accessToken: string; host: string; expiresInSeconds: number }>(
          `/api/platform/tenants/${this.id()}/support-token`,
          { reason: this.supportReason(), minutes: 30 },
        ),
      );
      this.supportToken.set(result);
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao emitir o token.');
    }
  }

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
