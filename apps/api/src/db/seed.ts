import type { DatabaseConnection } from '../core/db/types.js';
import { repository } from '../core/model/repository.js';
import { hashPassword } from '../core/security/crypto.js';
import type { TenantManager } from '../core/tenancy/manager.js';
import { repository as repo } from '../core/model/repository.js';
import { tenantAnnouncements, tenantEvents, tenantInvoices } from './control/entities.js';
import { createPlatformUser, seedPlatformRoles } from './control/bootstrap.js';
import { bootstrapTenant, seedSystemRoles } from './tenant/bootstrap.js';
import { accounts, companies, financeEntries, partners, userGrants, users } from './tenant/entities.js';

/**
 * Dados de demonstracao.
 *
 * O objetivo nao e "ter registros": e montar um cenario em que cada nivel de
 * acesso fique visivel. Cinco usuarios, quatro alcances diferentes, e a mesma
 * permissao (`finance.view`) valendo em lugares diferentes para cada um.
 */

export const DEMO_PASSWORD = 'Senha@123';
export const DEMO_PLATFORM_PASSWORD = 'Plataforma@123';

type SeedLogger = (message: string) => void;

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

export async function seedControlPlane(control: DatabaseConnection, log: SeedLogger): Promise<void> {
  await seedPlatformRoles(control);

  await createPlatformUser(control, {
    name: 'Operacao BaseERP',
    email: 'owner@baseerp.com',
    password: DEMO_PLATFORM_PASSWORD,
    roleSlugs: ['platform-owner'],
  });
  await createPlatformUser(control, {
    name: 'Suporte BaseERP',
    email: 'suporte@baseerp.com',
    password: DEMO_PLATFORM_PASSWORD,
    roleSlugs: ['platform-support'],
  });
  await createPlatformUser(control, {
    name: 'Financeiro BaseERP',
    email: 'financeiro@baseerp.com',
    password: DEMO_PLATFORM_PASSWORD,
    roleSlugs: ['platform-billing'],
  });

  log('  plataforma: owner@baseerp.com, suporte@baseerp.com, financeiro@baseerp.com');
}

const DESCRIPTIONS = [
  'Venda de mercadorias',
  'Compra de insumos',
  'Servico de frete',
  'Aluguel do galpao',
  'Energia eletrica',
  'Manutencao de frota',
];

function buildEntries(companyId: string, authorId: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const receivable = index % 2 === 0;
    const settled = index % 5 === 0;
    return {
      company_id: companyId,
      kind: receivable ? ('receivable' as const) : ('payable' as const),
      description: `${DESCRIPTIONS[index % DESCRIPTIONS.length]} #${index + 1}`,
      counterparty: receivable ? 'Cliente demonstracao' : 'Fornecedor demonstracao',
      amount: Number((1200 + index * 337.45).toFixed(2)),
      due_date: inDays(index * 3 - 15),
      status: settled ? ('settled' as const) : ('open' as const),
      settled_at: settled ? inDays(-1) : null,
      created_by: authorId,
    };
  });
}

/** Cria o cenario completo dentro de um tenant ja migrado. */
async function seedTenantScenario(db: DatabaseConnection, log: SeedLogger): Promise<void> {
  const roleIds = await seedSystemRoles(db);
  const accountRepo = repository(db, accounts);
  const companyRepo = repository(db, companies);
  const userRepo = repository(db, users);

  const north = await accountRepo.insert({ name: 'Grupo Norte', legal_name: 'Grupo Norte Participacoes S.A.' });
  const south = await accountRepo.insert({ name: 'Grupo Sul', legal_name: 'Grupo Sul Holding Ltda' });

  const distribuidora = await companyRepo.insert({
    account_id: north.id,
    name: 'Norte Distribuidora',
    document: '11.222.333/0001-44',
    city: 'Manaus',
    state: 'AM',
  });
  const logistica = await companyRepo.insert({
    account_id: north.id,
    name: 'Norte Logistica',
    document: '11.222.333/0002-25',
    city: 'Belem',
    state: 'PA',
  });
  const alimentos = await companyRepo.insert({
    account_id: south.id,
    name: 'Sul Alimentos',
    document: '55.666.777/0001-88',
    city: 'Curitiba',
    state: 'PR',
  });

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const makeUser = (name: string, email: string) =>
    userRepo.insert({ name, email, password_hash: passwordHash, status: 'active' });

  const ana = await makeUser('Ana Ribeiro', 'ana@acme.com');
  const bruno = await makeUser('Bruno Salles', 'bruno@acme.com');
  const carla = await makeUser('Carla Nunes', 'carla@acme.com');
  const diego = await makeUser('Diego Prado', 'diego@acme.com');
  const edu = await makeUser('Eduarda Lima', 'edu@acme.com');

  await repository(db, userGrants).insertMany([
    // Alcanca tudo dentro do tenant.
    { user_id: ana.id, role_id: roleIds.get('tenant-admin')!, level: 'tenant', scope_id: null },
    // Alcanca as duas empresas do Grupo Norte, e nada do Grupo Sul.
    { user_id: bruno.id, role_id: roleIds.get('account-manager')!, level: 'account', scope_id: north.id },
    // Alcanca somente a Norte Distribuidora.
    { user_id: carla.id, role_id: roleIds.get('company-manager')!, level: 'company', scope_id: distribuidora.id },
    // Mesma empresa da Carla, mas sem dar baixa nem excluir - a role nega essas duas acoes.
    { user_id: diego.id, role_id: roleIds.get('finance-analyst')!, level: 'company', scope_id: distribuidora.id },
    // Somente leitura, e apenas no Grupo Sul.
    { user_id: edu.id, role_id: roleIds.get('viewer')!, level: 'account', scope_id: south.id },
  ]);

  await repository(db, partners).insertMany([
    { company_id: distribuidora.id, name: 'Atacado Amazonas', kind: 'customer', document: '01.111.111/0001-11' },
    { company_id: distribuidora.id, name: 'Embalagens Norte', kind: 'supplier', document: '02.222.222/0001-22' },
    { company_id: logistica.id, name: 'Transportes Para', kind: 'both', document: '03.333.333/0001-33' },
    { company_id: alimentos.id, name: 'Mercado Curitiba', kind: 'customer', document: '04.444.444/0001-44' },
  ]);

  // Carga em lote: um INSERT com varios VALUES por bloco, dentro de uma transacao.
  const entries = [
    ...buildEntries(distribuidora.id, ana.id, 18),
    ...buildEntries(logistica.id, ana.id, 10),
    ...buildEntries(alimentos.id, ana.id, 12),
  ];
  const inserted = await db.transaction((tx) => repository(tx, financeEntries).insertMany(entries));

  log('  contas: Grupo Norte, Grupo Sul');
  log('  empresas: Norte Distribuidora, Norte Logistica, Sul Alimentos');
  log('  usuarios: ana (tenant), bruno (conta Norte), carla (empresa), diego (empresa sem baixa), edu (conta Sul)');
  log(`  financeiro: ${inserted} lancamento(s)`);
}

/**
 * Historico e cobranca do plano de controle.
 *
 * Sem isso o painel da plataforma abre vazio e a regua de inadimplencia nao
 * tem o que processar - justamente as duas coisas que valem a demonstracao.
 */
async function seedPlatformData(
  control: DatabaseConnection,
  tenantId: string,
  slug: string,
  log: SeedLogger,
): Promise<void> {
  const reference = (monthsAgo: number) => {
    const when = new Date();
    when.setMonth(when.getMonth() - monthsAgo);
    return `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}`;
  };

  await repo(control, tenantInvoices).insertMany([
    { tenant_id: tenantId, reference: reference(2), amount: 1290, status: 'paid', due_date: inDays(-60), paid_at: inDays(-58) },
    { tenant_id: tenantId, reference: reference(1), amount: 1290, status: 'paid', due_date: inDays(-30), paid_at: inDays(-29) },
    { tenant_id: tenantId, reference: reference(0), amount: 1290, status: 'open', due_date: inDays(6) },
  ]);

  await repo(control, tenantEvents).insertMany([
    {
      tenant_id: tenantId,
      type: 'tenant.created',
      actor_email: 'owner@baseerp.com',
      summary: `Tenant "${slug}" provisionado com banco proprio e migrations aplicadas.`,
    },
    {
      tenant_id: tenantId,
      type: 'datasource.checked',
      actor_email: 'suporte@baseerp.com',
      summary: 'Conexao verificada com sucesso.',
    },
  ]);

  log(`  plataforma: 3 fatura(s) e 2 evento(s) para "${slug}"`);
}

export async function seedDemoTenants(
  control: DatabaseConnection,
  manager: TenantManager,
  log: SeedLogger,
): Promise<void> {
  if (await manager.findBySlug('acme')) {
    log('  tenants de demonstracao ja existem');
    return;
  }

  const acme = await manager.provision({
    slug: 'acme',
    name: 'Acme Industrias',
    plan: 'business',
    status: 'active',
    dataSource: { driver: 'sqlite', config: { file: './data/tenants/acme.db' } },
  });
  await seedTenantScenario(acme.connection, log);
  await seedPlatformData(control, acme.tenant.id, acme.tenant.slug, log);
  log(`  tenant "${acme.tenant.slug}" pronto`);

  // Segundo tenant: prova que os dados nao se cruzam. E o exemplo do enunciado.
  const yooo = await manager.provision({
    slug: 'yooo',
    name: 'Yooo Comercio',
    plan: 'starter',
    status: 'trial',
    trialEndsAt: inDays(14),
    dataSource: { driver: 'sqlite', config: { file: './data/tenants/yooo.db' } },
  });
  await bootstrapTenant(yooo.connection, {
    admin: { name: 'Marcos Yooo', email: 'marcos@yooo.com', password: DEMO_PASSWORD },
    account: { name: 'Yooo Comercio' },
    company: { name: 'Yooo Matriz' },
  });
  await seedPlatformData(control, yooo.tenant.id, yooo.tenant.slug, log);

  // Um aviso global e um especifico: os dois caminhos aparecem no painel do cliente.
  await repo(control, tenantAnnouncements).insertMany([
    {
      tenant_id: null,
      title: 'Manutencao programada',
      body: 'Janela de manutencao no proximo domingo, das 2h as 4h.',
      severity: 'info',
      dismissible: true,
      starts_at: inDays(-1),
      ends_at: inDays(10),
    },
    {
      tenant_id: yooo.tenant.id,
      title: 'Periodo de avaliacao',
      body: 'Sua avaliacao termina em breve. Fale com o comercial para continuar.',
      severity: 'warning',
      dismissible: true,
      starts_at: inDays(-1),
      ends_at: inDays(14),
    },
  ]);

  log(`  tenant "${yooo.tenant.slug}" pronto (admin: marcos@yooo.com)`);
}
