import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from '../config/env.js';
import { runMigrations } from '../core/db/migrator.js';
import { connectFrom } from '../core/db/registry.js';
import { TenantManager } from '../core/tenancy/manager.js';
import { controlMigrations } from './control/migrations.js';
import { DEMO_PASSWORD, DEMO_PLATFORM_PASSWORD, seedControlPlane, seedDemoTenants } from './seed.js';
import { tenantMigrations } from './tenant/migrations.js';

// Importar os modulos registra os controllers - o seed valida permissoes contra o catalogo.
import '../modules/index.js';

const log = (message: string) => console.log(message);

async function open() {
  const control = await connectFrom(config.controlDatabase);
  const tenants = new TenantManager(control, {
    appSecret: config.appSecret,
    tenantMigrations,
    idleTimeoutMs: 0,
    log: (message) => log(message),
  });
  return { control, tenants };
}

async function migrate(): Promise<void> {
  const { control, tenants } = await open();
  log('migrando banco de controle...');
  const report = await runMigrations(control, controlMigrations, log);
  log(`  ${report.applied.length} aplicada(s), ${report.skipped.length} ja estava(m) em dia`);

  log('migrando bancos dos tenants...');
  const results = await tenants.migrateAll();
  for (const result of results) log(`  ${result.slug}: ${result.applied.length} aplicada(s)`);

  await tenants.close();
  await control.close();
}

async function seed(): Promise<void> {
  const { control, tenants } = await open();
  await runMigrations(control, controlMigrations, log);

  log('populando plano de controle...');
  await seedControlPlane(control, log);

  log('populando tenants de demonstracao...');
  await seedDemoTenants(control, tenants, log);

  await tenants.close();
  await control.close();
  printCredentials();
}

async function reset(): Promise<void> {
  const dataDir = resolve(process.cwd(), './data');
  log(`removendo ${dataDir}...`);
  await rm(dataDir, { recursive: true, force: true });
  await seed();
}

function printCredentials(): void {
  log('');
  log('pronto. credenciais de demonstracao:');
  log('');
  log(`  plataforma  http://localhost:${config.port}`);
  log(`    owner@baseerp.com       ${DEMO_PLATFORM_PASSWORD}   (tudo)`);
  log(`    suporte@baseerp.com     ${DEMO_PLATFORM_PASSWORD}   (leitura + token de suporte)`);
  log(`    financeiro@baseerp.com  ${DEMO_PLATFORM_PASSWORD}   (cobranca e bloqueio)`);
  log('');
  log(`  tenant acme  http://acme.localhost:${config.port}`);
  log(`    ana@acme.com     ${DEMO_PASSWORD}   nivel tenant   - alcanca tudo`);
  log(`    bruno@acme.com   ${DEMO_PASSWORD}   nivel conta    - so o Grupo Norte`);
  log(`    carla@acme.com   ${DEMO_PASSWORD}   nivel empresa  - so a Norte Distribuidora`);
  log(`    diego@acme.com   ${DEMO_PASSWORD}   nivel empresa  - mesma empresa, sem baixa nem exclusao`);
  log(`    edu@acme.com     ${DEMO_PASSWORD}   nivel conta    - so leitura, no Grupo Sul`);
  log('');
  log(`  tenant yooo  http://yooo.localhost:${config.port}`);
  log(`    marcos@yooo.com  ${DEMO_PASSWORD}   nivel tenant`);
  log('');
}

const command = process.argv[2] ?? 'migrate';

const commands: Record<string, () => Promise<void>> = { migrate, seed, reset };

const run = commands[command];
if (!run) {
  console.error(`comando desconhecido: ${command}. use migrate, seed ou reset.`);
  process.exit(1);
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
