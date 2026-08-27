import type { AccessLevel } from '../../core/access/levels.js';
import type { Camelize } from '../../core/http/dto.js';
import type { Model } from '../../core/model/entity.js';
import type { accounts, companies } from '../../db/tenant/entities.js';

/** DTOs derivados do modelo: mesma forma, chaves em camelCase. */
export type AccountDto = Camelize<Model<typeof accounts>>;
export type CompanyDto = Camelize<Model<typeof companies>>;

export interface AccountListItemDto extends AccountDto {
  readonly companyCount: number;
}

export interface CompanyListItemDto extends CompanyDto {
  readonly accountName: string;
}

export interface AccountDetailDto extends AccountDto {
  readonly companies: CompanyDto[];
}

/** Como o usuario chegou a este escopo - a UI mostra isso no seletor. */
export interface ReachDto {
  readonly level: AccessLevel;
  readonly levelLabel: string;
  readonly role: string;
}

export interface ContextCompanyDto extends CompanyDto {
  readonly reachedBy: ReachDto;
}

export interface ContextAccountDto {
  readonly id: string;
  readonly name: string;
  readonly companies: ContextCompanyDto[];
}
