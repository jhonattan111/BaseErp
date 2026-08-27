import { tenantDatasources, tenants } from '../../db/control/entities.js';
import { runMigrations, type Migration } from '../db/migrator.js';
import { getDriver } from '../db/registry.js';
import type { DatabaseConnection } from '../db/types.js';
import { camelize } from '../http/dto.js';
import type { Model } from '../model/entity.js';
import { Repository, repository } from '../model/repository.js';
import { decryptConfig, encryptConfig } from './secrets.js';
import {
  OPERATIONAL_STATUSES,
  TenantBlockedError,
  TenantNotFoundError,
  type TenantContext,
  type TenantDataSource,
  type TenantRecord,
  type TenantStatus,
} from './types.js';

type TenantModel = Model<typeof tenants>;
type DataSourceModel = Model<typeof tenantDatasources>;

function toRecord(model: TenantModel): TenantRecord {
  return camelize(model);
}

function toDataSource(model: DataSourceModel): TenantDataSource {
  return {
    id: model.id,
    tenantId: model.tenant_id,
    driver: model.driver,
    config: model.config as Record<string, unknown>,
    isPrimary: model.is_primary,
    label: model.label,
  };
}

interface CachedConnection {
  connection: DatabaseConnection;
  dataSource: TenantDataSource;
  lastUsedAt: number;
}

export interface TenantManagerOptions {
  readonly appSecret: string;
  readonly tenantMigrations: readonly Migration[];
  /** Fecha conexoes ociosas depois deste tempo. */
  readonly idleTimeoutMs?: number;
  readonly log?: (message: string) => void;
}

/**
 * Guarda uma conexao viva por tenant e resolve o contexto completo a partir do
 * slug do subdominio. E o unico ponto do sistema que sabe ONDE mora o banco de
 * cada cliente.
 */
export class TenantManager {
  private readonly connections = new Map<string, CachedConnection>();
  private readonly tenantRepo: Repository<typeof tenants>;
  private readonly dataSourceRepo: Repository<typeof tenantDatasources>;
  private sweeper: NodeJS.Timeout | null = null;

  constructor(
    private readonly control: DatabaseConnection,
    private readonly options: TenantManagerOptions,
  ) {
    this.tenantRepo = repository(control, tenants);
    this.dataSourceRepo = repository(control, tenantDatasources);

    const idle = options.idleTimeoutMs ?? 15 * 60 * 1000;
    if (idle > 0) {
      this.sweeper = setInterval(() => void this.sweep(idle), Math.min(idle, 60_000));
      this.sweeper.unref?.();
    }
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  async findBySlug(slug: string): Promise<TenantRecord | null> {
    const model = await this.tenantRepo.findOne({ slug });
    return model ? toRecord(model) : null;
  }

  async findById(id: string): Promise<TenantRecord | null> {
    const model = await this.tenantRepo.findById(id);
    return model ? toRecord(model) : null;
  }

  async list(filter: { status?: string; search?: string } = {}): Promise<TenantRecord[]> {
    const models = await this.tenantRepo.findMany(
      {
        ...(filter.status ? { status: filter.status as TenantStatus } : {}),
        ...(filter.search ? { name: { like: `%${filter.search}%` } } : {}),
      },
      { orderBy: ['name'] },
    );
    return models.map(toRecord);
  }

  async primaryDataSource(tenantId: string): Promise<TenantDataSource | null> {
    const model = await this.dataSourceRepo.findOne({ tenant_id: tenantId, is_primary: true });
    return model ? toDataSource(model) : null;
  }

  /** Conexao viva com o banco do tenant, criando ou reaproveitando o cache. */
  async connectionFor(
    tenant: TenantRecord,
  ): Promise<{ connection: DatabaseConnection; dataSource: TenantDataSource }> {
    const cached = this.connections.get(tenant.id);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return { connection: cached.connection, dataSource: cached.dataSource };
    }

    const dataSource = await this.primaryDataSource(tenant.id);
    if (!dataSource) {
      throw new Error(`Tenant "${tenant.slug}" nao possui fonte de dados primaria configurada.`);
    }

    const driver = getDriver(dataSource.driver);
    const config = driver.parseConfig(decryptConfig(dataSource.config, this.options.appSecret));
    const connection = await driver.connect(config);

    this.connections.set(tenant.id, { connection, dataSource, lastUsedAt: Date.now() });
    this.log(`tenant "${tenant.slug}" conectado via ${dataSource.driver}`);
    return { connection, dataSource };
  }

  /** Ponto de entrada da requisicao: slug do subdominio para contexto completo. */
  async resolve(slug: string): Promise<TenantContext> {
    const tenant = await this.findBySlug(slug);
    if (!tenant) throw new TenantNotFoundError(slug);

    if (!OPERATIONAL_STATUSES.includes(tenant.status)) {
      throw new TenantBlockedError(
        tenant,
        tenant.blockedReason ?? `Acesso suspenso. Situacao atual do tenant: ${tenant.status}.`,
      );
    }

    const { connection, dataSource } = await this.connectionFor(tenant);
    return { ...tenant, connection, dataSource };
  }

  /**
   * Cria o tenant, provisiona o banco dele e aplica as migrations.
   * Nao popula usuarios: quem faz isso e `bootstrapTenant`, para manter
   * provisionamento e povoamento separados.
   */
  async provision(input: {
    slug: string;
    name: string;
    plan?: string;
    status?: TenantStatus;
    trialEndsAt?: string | null;
    dataSource: { driver: string; label?: string; config: Record<string, unknown> };
  }): Promise<{ tenant: TenantRecord; connection: DatabaseConnection }> {
    if (await this.findBySlug(input.slug)) {
      throw new Error(`Ja existe um tenant com o slug "${input.slug}".`);
    }

    const driver = getDriver(input.dataSource.driver);
    const config = driver.parseConfig({ ...input.dataSource.config, driver: input.dataSource.driver });
    if (driver.provision) await driver.provision(config);

    const created = await this.control.transaction(async (tx) => {
      const tenant = await this.tenantRepo.withConnection(tx).insert({
        slug: input.slug,
        name: input.name,
        status: input.status ?? 'trial',
        plan: input.plan ?? 'starter',
        trial_ends_at: input.trialEndsAt ?? null,
      });
      await this.dataSourceRepo.withConnection(tx).insert({
        tenant_id: tenant.id,
        label: input.dataSource.label ?? 'Primario',
        driver: input.dataSource.driver,
        config: encryptConfig({ ...config }, this.options.appSecret),
        is_primary: true,
      });
      return tenant;
    });

    const tenant = toRecord(created);
    const { connection } = await this.connectionFor(tenant);
    await runMigrations(connection, this.options.tenantMigrations, (m) => this.log(`[${input.slug}]${m}`));

    return { tenant, connection };
  }

  /** Aplica migrations pendentes em todos os tenants (deploy de nova versao). */
  async migrateAll(): Promise<{ slug: string; applied: string[] }[]> {
    const results: { slug: string; applied: string[] }[] = [];
    for (const tenant of await this.list()) {
      if (tenant.status === 'canceled') continue;
      const { connection } = await this.connectionFor(tenant);
      const report = await runMigrations(connection, this.options.tenantMigrations, (m) =>
        this.log(`[${tenant.slug}]${m}`),
      );
      results.push({ slug: tenant.slug, applied: report.applied });
    }
    return results;
  }

  /** Testa a conexao e grava o resultado para o painel da plataforma exibir. */
  async healthCheck(dataSourceId: string): Promise<{ ok: boolean; error?: string }> {
    const model = await this.dataSourceRepo.findById(dataSourceId);
    if (!model) throw new Error('Fonte de dados nao encontrada.');

    let ok = true;
    let error: string | undefined;
    try {
      const driver = getDriver(model.driver);
      const config = driver.parseConfig(
        decryptConfig(model.config as Record<string, unknown>, this.options.appSecret),
      );
      const connection = await driver.connect(config);
      await connection.ping();
      await connection.close();
    } catch (err) {
      ok = false;
      error = err instanceof Error ? err.message : String(err);
    }

    await this.dataSourceRepo.update(dataSourceId, {
      last_check_status: ok ? 'ok' : 'error',
      last_check_at: new Date().toISOString(),
      last_check_error: error?.slice(0, 500) ?? null,
    });

    return ok ? { ok } : { ok, error };
  }

  /** Derruba a conexao em cache - use apos trocar a configuracao de um tenant. */
  async invalidate(tenantId: string): Promise<void> {
    const cached = this.connections.get(tenantId);
    if (!cached) return;
    this.connections.delete(tenantId);
    await cached.connection.close().catch(() => undefined);
  }

  private async sweep(idleMs: number): Promise<void> {
    const cutoff = Date.now() - idleMs;
    for (const [tenantId, cached] of this.connections) {
      if (cached.lastUsedAt >= cutoff) continue;
      this.connections.delete(tenantId);
      await cached.connection.close().catch(() => undefined);
      this.log(`conexao ociosa do tenant ${tenantId} encerrada`);
    }
  }

  activeConnections(): { tenantId: string; driver: string; idleSeconds: number }[] {
    const now = Date.now();
    return [...this.connections.entries()].map(([tenantId, cached]) => ({
      tenantId,
      driver: cached.dataSource.driver,
      idleSeconds: Math.round((now - cached.lastUsedAt) / 1000),
    }));
  }

  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const cached of this.connections.values()) {
      await cached.connection.close().catch(() => undefined);
    }
    this.connections.clear();
  }
}
