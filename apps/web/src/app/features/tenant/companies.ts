import { Component, inject, signal } from '@angular/core';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { Api, ApiFailure } from '../../core/api';
import { statusLabel } from '../../core/format';
import type { Account, Company } from '../../core/models';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'app-companies',
  imports: [ButtonModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './companies.html',
})
export class CompaniesPage {
  private readonly api = inject(Api);
  readonly store = inject(SessionStore);

  readonly statusLabel = statusLabel;
  readonly accounts = signal<Account[]>([]);
  readonly companies = signal<Company[]>([]);
  readonly error = signal<string | null>(null);
  readonly loading = signal(true);

  constructor() {
    this.api.get<{ accounts: Account[] }>('/api/org/accounts').subscribe({
      next: (data) => this.accounts.set(data.accounts),
      error: () => this.accounts.set([]),
    });

    this.api.get<{ companies: Company[] }>('/api/org/companies').subscribe({
      next: (data) => {
        this.companies.set(data.companies);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });
  }

  async select(company: Company): Promise<void> {
    await this.store.switchCompany(company.id);
  }
}
