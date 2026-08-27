import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AvatarModule } from '@fundamental-ngx/core/avatar';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { NestedListModule } from '@fundamental-ngx/core/nested-list';
import { ShellbarModule } from '@fundamental-ngx/core/shellbar';
import { SideNavigationModule } from '@fundamental-ngx/core/side-navigation';
import { SessionStore } from '../../core/session.store';

interface NavItem {
  path: string;
  label: string;
  glyph: string;
  permissions?: string[];
}

const NAV: NavItem[] = [
  { path: '/tenants', label: 'Tenants', glyph: 'building', permissions: ['platform.tenants.view'] },
  { path: '/cobranca', label: 'Cobranca', glyph: 'money-bills', permissions: ['platform.billing.view'] },
  { path: '/avisos', label: 'Avisos', glyph: 'bell', permissions: ['platform.announcements.view'] },
  { path: '/operadores', label: 'Operadores', glyph: 'key-user-settings', permissions: ['platform.operators.view'] },
];

@Component({
  selector: 'app-platform-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    AvatarModule,
    ButtonModule,
    IconModule,
    MessageStripModule,
    NestedListModule,
    ShellbarModule,
    SideNavigationModule,
  ],
  templateUrl: './platform-shell.html',
  styleUrl: '../tenant/shell.scss',
})
export class PlatformShell {
  private readonly store = inject(SessionStore);
  private readonly router = inject(Router);

  readonly user = this.store.user;

  /** Mesmo mecanismo do painel do tenant: o menu sai das permissoes efetivas. */
  readonly nav = computed(() => NAV.filter((item) => !item.permissions || this.store.canAny(...item.permissions)));

  readonly initials = computed(() => {
    const name = this.user()?.name ?? '';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('');
  });

  async logout(): Promise<void> {
    await this.store.logout();
    await this.router.navigate(['/login']);
  }
}
