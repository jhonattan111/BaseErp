import { Component, inject, signal } from '@angular/core';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { Api, ApiFailure } from '../../core/api';
import { dateTime } from '../../core/format';
import type { AuditEntry } from '../../core/models';

@Component({
  selector: 'app-audit',
  imports: [ButtonModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './audit.html',
})
export class AuditPage {
  private readonly api = inject(Api);

  readonly dateTime = dateTime;
  readonly entries = signal<AuditEntry[]>([]);
  readonly error = signal<string | null>(null);
  readonly loading = signal(true);
  readonly outcome = signal<string>('');

  constructor() {
    this.reload();
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<{ entries: AuditEntry[] }>('/api/access/audit', { outcome: this.outcome(), limit: 200 }).subscribe({
      next: (data) => {
        this.entries.set(data.entries);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });
  }

  filter(outcome: string): void {
    this.outcome.set(outcome);
    this.reload();
  }
}
