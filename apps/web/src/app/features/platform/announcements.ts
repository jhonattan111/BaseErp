import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { SelectModule } from '@fundamental-ngx/core/select';
import { TitleModule } from '@fundamental-ngx/core/title';
import { firstValueFrom } from 'rxjs';
import { Api, ApiFailure } from '../../core/api';
import { CanDirective } from '../../core/can.directive';
import { date } from '../../core/format';
import type { Announcement, Tenant } from '../../core/models';

@Component({
  selector: 'app-announcements',
  imports: [FormsModule, ButtonModule, CanDirective, FormModule, MessageStripModule, SelectModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './announcements.html',
})
export class AnnouncementsPage {
  private readonly api = inject(Api);

  readonly date = date;
  readonly announcements = signal<Announcement[]>([]);
  readonly tenants = signal<Tenant[]>([]);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly loading = signal(true);
  readonly creating = signal(false);

  readonly draft = signal({ tenantId: '', title: '', body: '', severity: 'info' });

  constructor() {
    this.reload();
    this.api.get<{ tenants: Tenant[] }>('/api/platform/tenants').subscribe({
      next: (data) => this.tenants.set(data.tenants),
      error: () => this.tenants.set([]),
    });
  }

  reload(): void {
    this.loading.set(true);
    this.api.get<{ announcements: Announcement[] }>('/api/platform/announcements').subscribe({
      next: (data) => {
        this.announcements.set(data.announcements);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });
  }

  patch(part: Partial<ReturnType<AnnouncementsPage['draft']>>): void {
    this.draft.set({ ...this.draft(), ...part });
  }

  async create(): Promise<void> {
    const draft = this.draft();
    this.error.set(null);
    try {
      await firstValueFrom(
        this.api.post('/api/platform/announcements', {
          tenantId: draft.tenantId || null,
          title: draft.title,
          body: draft.body,
          severity: draft.severity,
        }),
      );
      this.notice.set(
        draft.tenantId ? 'Aviso publicado para o tenant.' : 'Aviso global publicado para todos os tenants.',
      );
      this.draft.set({ tenantId: '', title: '', body: '', severity: 'info' });
      this.creating.set(false);
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao publicar.');
    }
  }

  async remove(announcement: Announcement): Promise<void> {
    try {
      await firstValueFrom(this.api.delete(`/api/platform/announcements/${announcement.id}`));
      this.reload();
    } catch (failure) {
      this.error.set(failure instanceof ApiFailure ? failure.message : 'Falha ao remover.');
    }
  }
}
