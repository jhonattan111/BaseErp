import type { Routes } from '@angular/router';
import { authGuard, guestGuard, permissionGuard, planeGuard } from './core/guards';
import { HOST_INFO } from './core/plane';

/**
 * Duas arvores de rota, escolhidas pelo endereco.
 *
 * `acme.baseerp.com` carrega o painel do tenant; `baseerp.com` carrega o painel
 * da plataforma. E o mesmo bundle - quem decide e o subdominio, igual no
 * back-end.
 */
const tenantRoutes: Routes = [
  {
    path: '',
    canActivate: [authGuard, planeGuard('tenant')],
    loadComponent: () => import('./features/tenant/tenant-shell').then((m) => m.TenantShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inicio' },
      {
        path: 'inicio',
        loadComponent: () => import('./features/tenant/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'financeiro',
        canActivate: [permissionGuard('finance.view')],
        loadComponent: () => import('./features/tenant/finance').then((m) => m.FinancePage),
      },
      {
        path: 'empresas',
        canActivate: [permissionGuard('org.companies.view')],
        loadComponent: () => import('./features/tenant/companies').then((m) => m.CompaniesPage),
      },
      {
        path: 'usuarios',
        canActivate: [permissionGuard('access.users.view')],
        loadComponent: () => import('./features/tenant/users').then((m) => m.UsersPage),
      },
      {
        path: 'roles',
        canActivate: [permissionGuard('access.roles.view')],
        loadComponent: () => import('./features/tenant/roles').then((m) => m.RolesPage),
      },
      {
        path: 'acessos',
        loadComponent: () => import('./features/tenant/access-explorer').then((m) => m.AccessExplorer),
      },
      {
        path: 'auditoria',
        canActivate: [permissionGuard('access.audit')],
        loadComponent: () => import('./features/tenant/audit').then((m) => m.AuditPage),
      },
    ],
  },
];

const platformRoutes: Routes = [
  {
    path: '',
    canActivate: [authGuard, planeGuard('control')],
    loadComponent: () => import('./features/platform/platform-shell').then((m) => m.PlatformShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'tenants' },
      {
        path: 'tenants',
        canActivate: [permissionGuard('platform.tenants.view')],
        loadComponent: () => import('./features/platform/tenants').then((m) => m.TenantsPage),
      },
      {
        path: 'tenants/:id',
        canActivate: [permissionGuard('platform.tenants.view')],
        loadComponent: () => import('./features/platform/tenant-detail').then((m) => m.TenantDetail),
      },
      {
        path: 'cobranca',
        canActivate: [permissionGuard('platform.billing.view')],
        loadComponent: () => import('./features/platform/billing').then((m) => m.BillingPage),
      },
      {
        path: 'avisos',
        canActivate: [permissionGuard('platform.announcements.view')],
        loadComponent: () => import('./features/platform/announcements').then((m) => m.AnnouncementsPage),
      },
      {
        path: 'operadores',
        canActivate: [permissionGuard('platform.operators.view')],
        loadComponent: () => import('./features/platform/operators').then((m) => m.OperatorsPage),
      },
    ],
  },
];

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login').then((m) => m.LoginPage),
  },
  {
    path: 'negado',
    loadComponent: () => import('./features/auth/denied').then((m) => m.DeniedPage),
  },
  ...(HOST_INFO.plane === 'tenant' ? tenantRoutes : platformRoutes),
  { path: '**', redirectTo: '' },
];
