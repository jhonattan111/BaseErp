import type { tenantDatasources, tenants } from '../../db/control/entities.js';
import type { DatabaseConnection } from '../db/types.js';
import type { Camelize } from '../http/dto.js';
import type { Model } from '../model/entity.js';

export const TENANT_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'canceled'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/** Status que ainda permitem operar. `past_due` entra com aviso no painel. */
export const OPERATIONAL_STATUSES: readonly TenantStatus[] = ['trial', 'active', 'past_due'];

/** DTO do tenant: o modelo do banco em camelCase. */
export type TenantRecord = Camelize<Model<typeof tenants>>;

export type TenantDataSourceRecord = Camelize<Model<typeof tenantDatasources>>;

export interface TenantDataSource {
  readonly id: string;
  readonly tenantId: string;
  readonly driver: string;
  readonly config: Record<string, unknown>;
  readonly isPrimary: boolean;
  readonly label: string;
}

/** Tenant resolvido: dados + conexao viva com o banco dele. */
export interface TenantContext extends TenantRecord {
  readonly connection: DatabaseConnection;
  readonly dataSource: TenantDataSource;
}

export class TenantNotFoundError extends Error {
  constructor(readonly slug: string) {
    super(`Tenant "${slug}" nao encontrado.`);
    this.name = 'TenantNotFoundError';
  }
}

export class TenantBlockedError extends Error {
  constructor(
    readonly tenant: TenantRecord,
    message: string,
  ) {
    super(message);
    this.name = 'TenantBlockedError';
  }
}
