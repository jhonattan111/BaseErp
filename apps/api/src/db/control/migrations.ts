import type { Migration } from '../../core/db/migrator.js';
import {
  platformRolePermissions,
  platformRoles,
  platformSessions,
  platformUserRoles,
  platformUsers,
  tenantAnnouncements,
  tenantDatasources,
  tenantEvents,
  tenantInvoices,
  tenants,
} from './entities.js';

/**
 * Migrations do banco de controle.
 *
 * Elas nao descrevem colunas: apontam para entidades. O DDL sai do dialeto
 * ativo, entao o mesmo arquivo cria o schema em SQLite, Postgres ou MySQL.
 */
export const controlMigrations: Migration[] = [
  {
    id: '0001_tenants',
    description: 'Tenants e suas fontes de dados',
    up: ({ ddl }) => ddl.create(tenants, tenantDatasources),
  },
  {
    id: '0002_platform_identity',
    description: 'Operadores da plataforma, roles e sessoes',
    up: ({ ddl }) =>
      ddl.create(platformUsers, platformRoles, platformRolePermissions, platformUserRoles, platformSessions),
  },
  {
    id: '0003_billing_and_notices',
    description: 'Cobranca, bloqueios e avisos no painel',
    up: ({ ddl }) => ddl.create(tenantInvoices, tenantAnnouncements, tenantEvents),
  },
];
