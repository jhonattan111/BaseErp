import { Component, inject, signal } from '@angular/core';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { Api, ApiFailure } from '../../core/api';
import type { PermissionEntry, Role } from '../../core/models';

interface RolesResponse {
  roles: Role[];
  levels: { level: string; label: string }[];
  catalog: PermissionEntry[];
}

@Component({
  selector: 'app-roles',
  imports: [ButtonModule, MessageStripModule, TitleModule],
  styleUrl: '../../shared/page.scss',
  templateUrl: './roles.html',
})
export class RolesPage {
  private readonly api = inject(Api);

  readonly roles = signal<Role[]>([]);
  readonly catalog = signal<PermissionEntry[]>([]);
  readonly error = signal<string | null>(null);
  readonly loading = signal(true);
  readonly expanded = signal<string | null>(null);

  constructor() {
    this.api.get<RolesResponse>('/api/access/roles').subscribe({
      next: (data) => {
        this.roles.set(data.roles);
        this.catalog.set(data.catalog ?? []);
        this.loading.set(false);
      },
      error: (failure: ApiFailure) => {
        this.error.set(failure.message);
        this.loading.set(false);
      },
    });
  }

  toggle(roleId: string): void {
    this.expanded.set(this.expanded() === roleId ? null : roleId);
  }

  /** Expande um curinga contra o catalogo para mostrar o que ele realmente cobre. */
  expand(pattern: string): string[] {
    const permissions = this.catalog().map((entry) => entry.permission);
    const value = pattern.startsWith('!') ? pattern.slice(1) : pattern;
    if (value === '*') return permissions;
    if (value.endsWith('.*')) {
      const prefix = value.slice(0, -1);
      return permissions.filter((permission) => permission.startsWith(prefix));
    }
    return [value];
  }
}
