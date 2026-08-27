import type { Camelize } from '../../core/http/dto.js';
import type { Model } from '../../core/model/entity.js';
import type {
  platformUsers,
  tenantAnnouncements,
  tenantEvents,
  tenantInvoices,
} from '../../db/control/entities.js';
import type { TenantRecord } from '../../core/tenancy/types.js';

export type InvoiceDto = Camelize<Model<typeof tenantInvoices>>;
export type AnnouncementDto = Camelize<Model<typeof tenantAnnouncements>>;
export type TenantEventDto = Camelize<Model<typeof tenantEvents>>;

/** O hash de senha nunca sai daqui. */
export type OperatorDto = Omit<Camelize<Model<typeof platformUsers>>, 'passwordHash'> & {
  readonly roles: { id: string; slug: string; name: string }[];
};

export interface TenantListItemDto extends TenantRecord {
  /** Endereco de acesso do cliente, montado a partir do slug. */
  readonly host: string;
  readonly overdueInvoices: number;
}

export interface DataSourceDto {
  readonly id: string;
  readonly label: string;
  readonly driver: string;
  /** Segredos ja mascarados. */
  readonly config: Record<string, unknown>;
  readonly lastCheckStatus: string | null;
  readonly lastCheckAt: string | null;
  readonly lastCheckError: string | null;
}

export interface TenantDetailDto {
  readonly tenant: TenantListItemDto;
  readonly dataSource: DataSourceDto | null;
  readonly events: TenantEventDto[];
  readonly invoices: InvoiceDto[];
}
