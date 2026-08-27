import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { Api } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { money } from '../../core/format';
import type { CompanyBalance, FinanceList } from '../../core/models';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, ButtonModule, CanDirective, IconModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private readonly api = inject(Api);
  readonly store = inject(SessionStore);

  readonly money = money;
  readonly finance = signal<FinanceList | null>(null);
  readonly balances = signal<CompanyBalance[]>([]);
  readonly loading = signal(true);

  constructor() {
    this.load();
  }

  private load(): void {
    if (this.store.can('finance.view') && this.store.companyId()) {
      this.api.get<FinanceList>('/api/finance', { pageSize: 1 }).subscribe({
        next: (data) => this.finance.set(data),
        error: () => this.finance.set(null),
        complete: () => this.loading.set(false),
      });
    } else {
      this.loading.set(false);
    }

    if (this.store.can('finance.consolidate')) {
      this.api
        .get<{ companies: CompanyBalance[] }>('/api/finance/reports/by-company')
        .subscribe({ next: (data) => this.balances.set(data.companies), error: () => this.balances.set([]) });
    }
  }
}
