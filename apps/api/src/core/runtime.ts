import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../config/env.js';
import type { PermissionDescriptor } from './access/permission.js';
import type { DatabaseConnection } from './db/types.js';
import type { TenantManager } from './tenancy/manager.js';

/** Servicos de processo compartilhados por todas as requisicoes. */
export interface Runtime {
  readonly config: AppConfig;
  /** Banco principal (plano de controle). */
  readonly control: DatabaseConnection;
  readonly tenants: TenantManager;
  /** Catalogo de permissoes derivado dos controllers, congelado na inicializacao. */
  readonly catalog: readonly PermissionDescriptor[];
  readonly log: FastifyBaseLogger;
}

declare module 'fastify' {
  interface FastifyInstance {
    runtime: Runtime;
  }
}
