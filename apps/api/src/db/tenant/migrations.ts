import type { Migration } from '../../core/db/migrator.js';
import {
  accounts,
  auditLog,
  companies,
  financeEntries,
  partners,
  rolePermissions,
  roles,
  sessions,
  userGrants,
  users,
} from './entities.js';

/** Migrations do banco de cada tenant. Ver `entities.ts` para a forma das tabelas. */
export const tenantMigrations: Migration[] = [
  {
    id: '0001_organization',
    description: 'Contas e empresas',
    up: ({ ddl }) => ddl.create(accounts, companies),
  },
  {
    id: '0002_identity_and_access',
    description: 'Usuarios, roles, permissoes e concessoes',
    up: ({ ddl }) => ddl.create(users, roles, rolePermissions, userGrants, sessions, auditLog),
  },
  {
    id: '0003_demo_modules',
    description: 'Modulos de demonstracao (financeiro e cadastros)',
    up: ({ ddl }) => ddl.create(financeEntries, partners),
  },
];
