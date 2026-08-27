import type { Camelize } from '../../core/http/dto.js';
import type { Model } from '../../core/model/entity.js';
import type { financeEntries } from '../../db/tenant/entities.js';

export type FinanceEntryDto = Camelize<Model<typeof financeEntries>>;

export interface FinanceTotalsDto {
  readonly openPayable: number;
  readonly openReceivable: number;
  readonly balance: number;
  readonly overdueCount: number;
}

export interface FinanceListDto {
  readonly entries: FinanceEntryDto[];
  readonly totals: FinanceTotalsDto;
  readonly companyId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly pages: number;
  readonly total: number;
}

export interface FinanceBucketDto {
  readonly kind: string;
  readonly status: string;
  readonly quantity: number;
  readonly total: number;
}

/** Linha do relatorio consolidado entre empresas - so aparece para quem alcanca mais de uma. */
export interface FinanceByCompanyDto {
  readonly companyId: string;
  readonly companyName: string;
  readonly accountName: string;
  readonly openPayable: number;
  readonly openReceivable: number;
  readonly balance: number;
}
