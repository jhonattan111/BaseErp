import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { SelectModule } from '@fundamental-ngx/core/select';
import { TitleModule } from '@fundamental-ngx/core/title';
import { firstValueFrom } from 'rxjs';
import { Api, ApiFailure } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { date, statusLabel } from '../../core/format';
import type { DriverInfo, Tenant } from '../../core/models';

interface TenantsResponse {
  tenants: Tenant[];
  total: number;
  liveConnections: { tenantId: string; driver: string; idleSeconds: number }[];
}

@Component({
  selector: 'app-platform-tenants',
  imports: [
    FormsModule,
    RouterLink,
    ButtonModule,
    CanDirective,
    FormModule,
    IconModule,
    MessageStripModule,
    SelectModule,
    TitleModule,
  ],
  styleUrl: '../../shared/page.scss',
  templateUrl: './tenants.html',
})
export class TenantsPage {
  private readonly api = inject(Api);

  readonly date = date;
  readonly statusLabel = statusLabel;

  readonly data = signal<TenantsResponse | null>(null);
  readonly drivers = signal<DriverInfo[]>([]);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly loading = signal(true);
  readonly creating = signal(false);
  readonly statusFilter = signal('');

  readonly draft = signal({
    slug: '',
    name: '',
    plan: 'starter',
    driver: 'sqlite',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
  });

  constructor() {
    this.reload();
    this.api.get<{ drivers: DriverInfo[] }>('/api/platform/tenants/drivers').subscribe({
      next: (data) => this.drivers.set(data.drivers),
      error: () => this.drivers.set([]),
    });
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<TenantsResponse>('/api/platform/tenants', { status: this.statusFilter() }).subscribe({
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

  filter(status: string): void {
    this.statusFilter.set(status);
    this.reload();
  }

  patch(part: Partial<ReturnType<TenantsPage['draft']>>): void {
    this.draft.set({ ...this.draft(), ...part });
  }

  async create(): Promise<void> {
    const draft = this.draft();
    this.error.set(null);
    this.notice.set(null);
    try {
      const created = await firstValueFrom(
        this.api.post<{ tenant: Tenant; loginAt: string }>('/api/platform/tenants', {
          slug: draft.slug,
          name: draft.name,
          plan: draft.plan,
          dataSource: { driver: draft.driver },
          admin: { name: draft.adminName, email: draft.adminEmail, password: draft.adminPassword },
        }),
      );
      // Provisionar, migrar e povoar acontecem em uma chamada so.
      this.notice.set(`Tenant "${created.tenant.slug}" criado, migrado e com admin pronto em ${created.loginAt}.`);
      this.creating.set(false);
      this.draft.set({
        slug: '',
        name: '',
        plan: 'starter',
        driver: 'sqlite',
        adminName: '',
        adminEmail: '',
        adminPassword: '',
      });
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao criar o tenant.');
    }
  }
}
