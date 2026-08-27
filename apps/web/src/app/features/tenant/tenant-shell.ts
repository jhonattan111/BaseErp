import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvatarModule } from '@fundamental-ngx/core/avatar';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { NestedListModule } from '@fundamental-ngx/core/nested-list';
import { SelectModule } from '@fundamental-ngx/core/select';
import { ShellbarModule } from '@fundamental-ngx/core/shellbar';
import { SideNavigationModule } from '@fundamental-ngx/core/side-navigation';
import { Api } from '../../core/api';
import type { Notice } from '../../core/models';
import { SessionStore } from '../../core/session.store';

interface NavItem {
  path: string;
  label: string;
  glyph: string;
  /** Some do menu quando o usuario nao tem nenhuma destas. */
  permissions?: string[];
}

const NAV: NavItem[] = [
  { path: '/inicio', label: 'Inicio', glyph: 'home' },
  { path: '/financeiro', label: 'Financeiro', glyph: 'money-bills', permissions: ['finance.view'] },
  { path: '/empresas', label: 'Empresas', glyph: 'building', permissions: ['org.companies.view'] },
  { path: '/usuarios', label: 'Usuarios', glyph: 'employee', permissions: ['access.users.view'] },
  { path: '/roles', label: 'Roles', glyph: 'key-user-settings', permissions: ['access.roles.view'] },
  { path: '/acessos', label: 'Meus acessos', glyph: 'permission' },
  { path: '/auditoria', label: 'Auditoria', glyph: 'history', permissions: ['access.audit'] },
];

@Component({
  selector: 'app-tenant-shell',
  imports: [
    DatePipe,
    FormsModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    AvatarModule,
    ButtonModule,
    IconModule,
    MessageStripModule,
    NestedListModule,
    SelectModule,
    ShellbarModule,
    SideNavigationModule,
  ],
  templateUrl: './tenant-shell.html',
  styleUrl: './shell.scss',
})
export class TenantShell {
  private readonly store = inject(SessionStore);
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly user = this.store.user;
  readonly tenant = computed(() => this.store.session()?.tenant ?? null);
  readonly companies = this.store.companies;
  readonly company = this.store.company;
  readonly canSwitchCompany = this.store.canSwitchCompany;
  readonly level = computed(() => this.store.me()?.highestLevelLabel ?? null);
  readonly switching = signal(false);
  readonly notices = signal<Notice | null>(null);

  /** O menu e montado a partir das permissoes efetivas - nao ha lista fixa. */
  readonly nav = computed(() =>
    NAV.filter((item) => !item.permissions || this.store.canAny(...item.permissions)),
  );

  readonly initials = computed(() => {
    const name = this.user()?.name ?? '';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('');
  });

  constructor() {
    this.api.get<Notice>('/api/notices').subscribe({
      next: (notice) => this.notices.set(notice),
      error: () => this.notices.set(null),
    });
  }

  async onCompanyChange(companyId: string): Promise<void> {
    if (!companyId || companyId === this.store.companyId()) return;
    this.switching.set(true);
    try {
      // Trocar de empresa recarrega as permissoes: o menu pode mudar aqui.
      await this.store.switchCompany(companyId);
    } finally {
      this.switching.set(false);
    }
  }

  async logout(): Promise<void> {
    await this.store.logout();
    await this.router.navigate(['/login']);
  }
}
