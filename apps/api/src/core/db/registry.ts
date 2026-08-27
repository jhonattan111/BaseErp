import { postgresDriver } from './drivers/postgres.js';
import { sqliteDriver } from './drivers/sqlite.js';
import { DatabaseError, type DataSourceConfig, type DatabaseConnection, type DatabaseDriver } from './types.js';

const drivers = new Map<string, DatabaseDriver<never>>();

export function registerDriver<T extends DataSourceConfig>(driver: DatabaseDriver<T>): void {
  drivers.set(driver.name, driver as unknown as DatabaseDriver<never>);
}

export function getDriver(name: string): DatabaseDriver<DataSourceConfig> {
  const driver = drivers.get(name);
  if (!driver) {
    const available = [...drivers.keys()].join(', ') || 'nenhum';
    throw new DatabaseError(`Driver "${name}" nao registrado. Disponiveis: ${available}.`);
  }
  return driver as unknown as DatabaseDriver<DataSourceConfig>;
}

export function listDrivers(): DatabaseDriver<DataSourceConfig>[] {
  return [...drivers.values()] as unknown as DatabaseDriver<DataSourceConfig>[];
}

/** Abre uma conexao a partir de uma configuracao crua vinda do banco de controle. */
export async function connectFrom(raw: Record<string, unknown>): Promise<DatabaseConnection> {
  const driverName = String(raw.driver ?? '');
  const driver = getDriver(driverName);
  return driver.connect(driver.parseConfig(raw));
}

registerDriver(sqliteDriver);
registerDriver(postgresDriver);
