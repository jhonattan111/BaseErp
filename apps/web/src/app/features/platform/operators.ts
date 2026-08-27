import { Component, inject, signal } from '@angular/core';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { Api, ApiFailure } from '../../core/api';
import { dateTime, statusLabel } from '../../core/format';
import type { Operator } from '../../core/models';

interface PlatformRole {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
}

@Component({
  selector: 'app-operators',
  imports: [ButtonModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './operators.html',
})
export class OperatorsPage {
  private readonly api = inject(Api);

  readonly dateTime = dateTime;
  readonly statusLabel = statusLabel;

  readonly operators = signal<Operator[]>([]);
  readonly roles = signal<PlatformRole[]>([]);
  readonly error = signal<string | null>(null);
  readonly loading = signal(true);

  constructor() {
    this.api.get<{ operators: Operator[] }>('/api/platform/operators').subscribe({
      next: (data) => {
        this.operators.set(data.operators);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });

    this.api.get<{ roles: PlatformRole[] }>('/api/platform/operators/roles').subscribe({
      next: (data) => this.roles.set(data.roles),
      error: () => this.roles.set([]),
    });
  }
}
