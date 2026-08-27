# BaseERP

Showroom de **modelos de acesso** para um ERP multi-tenant. O objetivo não é ser
um ERP completo — é mostrar, em código que roda, como se organiza autenticação,
multi-tenancy, hierarquia de escopos e permissões granulares em um produto
desse porte.

O módulo financeiro existe só como cobaia: é ele que exercita o catálogo de
permissões de ponta a ponta.

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| API | **Fastify 5 + TypeScript** | Rápido, plugin system explícito, hooks no lugar certo do ciclo |
| Banco | **Interface própria de conector** | O requisito é "qualquer banco com conector"; nenhum ORM tradicional atende isso em runtime |
| Driver de referência | **`node:sqlite`** | Embutido no Node 22.5+; zero dependência nativa para rodar o projeto |
| Segundo driver | **PostgreSQL** (opcional) | Prova que o núcleo não depende do SQLite |
| Modelo | **Entidades declarativas** | Uma spec gera o tipo TS, o DDL da migration e os tipos do query builder |
| CRUD | **Repository genérico tipado** | `findById`, `insert`, `insertMany`, `paginate`, `upsert` |
| Consulta pesada | **Kysely** sobre o conector | Query builder tipado e agnóstico de dialeto — joins, agregação, relatório |
| Fronteira | **DTOs** | O modelo (`snake_case`, fiel ao banco) nunca vaza para a resposta |
| Front-end | **Angular 22 + Fundamental NGX** | Componentes SAP Fiori; o painel monta o menu a partir das permissões efetivas |

## Rodando

```bash
npm install
```

```bash
npm run db:reset
```

```bash
npm run dev
```

```bash
npm run dev:web
```

- Painel da plataforma: <http://localhost:4200>
- Painel do tenant: <http://acme.localhost:4200>
- API — plano de plataforma: <http://localhost:3333>
- API — plano de tenant: <http://acme.localhost:3333> (os navegadores resolvem
  `*.localhost` sozinhos, sem mexer no `hosts`)
- Documentação da API: <http://localhost:3333/docs>
- Catálogo de permissões: `GET /api/meta/permissions`

Sem DNS? Use o header `x-tenant-slug: acme` — habilitado só fora de produção.

## Multi-tenancy

Dois planos, dois bancos, um único código:

```
                       ┌──────────────────────────────┐
  baseerp.com     ───► │  plano de CONTROLE           │
  admin.baseerp.com    │  tenants, fontes de dados,   │
                       │  operadores, cobrança, avisos│
                       └──────────────┬───────────────┘
                                      │ aponta para
                       ┌──────────────▼───────────────┐
  acme.baseerp.com ──► │  banco do tenant acme        │
  yooo.baseerp.com ──► │  banco do tenant yooo        │
                       │  contas, empresas, usuários, │
                       │  roles, concessões, dados    │
                       └──────────────────────────────┘
```

O subdomínio é resolvido em um hook `onRequest` (`core/tenancy/host.ts`), antes
de qualquer autenticação. A partir dele o `TenantManager` abre — e reaproveita —
uma conexão com o banco daquele cliente.

Três consequências que o projeto demonstra na prática:

- **Bloqueio vale no ato.** Suspender um tenant derruba o subdomínio inteiro com
  `423`, antes do login.
- **Token não atravessa tenant.** Um JWT emitido para `acme` apresentado em
  `yooo` é recusado, mesmo que o e-mail exista nos dois.
- **Cada tenant pode morar em um banco diferente.** O driver e a configuração
  ficam no banco de controle, com os segredos cifrados em AES-256-GCM.

## Modelo de acesso

### Permissão = controller + método

Cada controller declara um **recurso**; cada método, uma **ação**. A permissão é
a junção dos dois — não existe lista escrita à mão em lugar nenhum.

```ts
@Controller({ prefix: '/api/finance', resource: 'finance' })
export class FinanceController {
  @Get('/')             list()   {}   // finance.view    (ação derivada do verbo)
  @Put('/:id')          update() {}   // finance.update
  @Post('/:id/settle', { action: 'settle' })
                        settle() {}   // finance.settle   (ação nomeada)
}
```

Verbo → ação padrão: `GET→view`, `POST→create`, `PUT/PATCH→update`,
`DELETE→delete`. Uma ação nomeada separa o que o verbo juntaria: quem concilia
(`finance.settle`) não precisa poder editar valores (`finance.update`).

O catálogo sai da introspecção do código — hoje **50 permissões** em 11 recursos:

```
access                  audit, matrix
access.grants           create, delete, view
access.roles            create, delete, update, view
access.users            create, reset-password, revoke-sessions, update, view
finance                 consolidate, create, delete, export, import, settle, update, view
org.accounts            create, delete, update, view
org.companies           create, delete, update, view
platform.announcements  create, delete, view
platform.billing        create, dunning, update, view
platform.operators      create, revoke-sessions, update, view
platform.tenants        block, create, events, migrate, support, test-datasource, unblock, update, view
```

### Níveis de alcance

O nível diz **até onde** a permissão chega. Os dois eixos são ortogonais: dá
para ter `finance.view` no nível `tenant` e `finance.update` só em uma empresa.

| Nível | Alcança |
|---|---|
| `platform` | todos os tenants — é a operação do produto |
| `tenant` | todas as contas e empresas de um cliente |
| `account` | todas as empresas de uma conta (grupo econômico) |
| `company` | uma empresa |

Alcance **só desce** na hierarquia: uma concessão de empresa nunca autoriza uma
ação mirada na conta, mesmo que a empresa pertença a ela.

### Concessão

```
usuário  +  role (conjunto de permissões)  +  nível  +  escopo
```

Padrões aceitos em uma role: `finance.view`, o curinga `finance.*`, o curinga
total `*` e a **negação** `!finance.settle` — que vence qualquer concessão, de
qualquer role, em qualquer ordem.

### Não se delega o que não se tem

Toda concessão passa por três guardas (`modules/access/access.service.ts`):

1. quem concede precisa alcançar o escopo alvo;
2. não se concede um alcance maior que o próprio;
3. não se concede uma permissão que você mesmo não tem naquele escopo.

A terceira é a que impede o clássico "crio uma role com `*` e me dou ela".

### O explicador

A pergunta que todo ERP multi-tenant recebe do suporte é *"por que o fulano não
consegue ver isso?"*. Aqui ela tem endpoint:

```bash
curl -X POST http://acme.localhost:3333/api/access/explain \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"permission":"finance.settle","userId":"..."}'
```

```jsonc
// negado
{ "allowed": false, "reason": "explicitly_denied",
  "message": "Uma role nega explicitamente esta permissao. Role: Analista financeiro (!finance.settle)." }

// permitido
{ "allowed": true,
  "via": { "level": "company", "roleName": "Gestor da empresa", "pattern": "finance.*" } }
```

`GET /api/access/matrix` devolve a mesma informação em forma de tabela
permissão × empresa.

## Cenário de demonstração

`npm run db:reset` monta dois tenants. No `acme`, cinco usuários com alcances
diferentes — todos com a senha `Senha@123`:

| Usuário | Nível | Alcança | Detalhe |
|---|---|---|---|
| `ana@acme.com` | tenant | 3 empresas | administra tudo |
| `bruno@acme.com` | conta | 2 empresas (Grupo Norte) | não enxerga o Grupo Sul |
| `carla@acme.com` | empresa | 1 empresa | opera a Norte Distribuidora por completo |
| `diego@acme.com` | empresa | 1 empresa | mesma empresa da Carla, mas a role **nega** baixa e exclusão |
| `edu@acme.com` | conta | 1 empresa (Grupo Sul) | somente leitura |

Operadores da plataforma, em <http://localhost:3333>, com a senha
`Plataforma@123`:

| Operador | Pode |
|---|---|
| `owner@baseerp.com` | tudo |
| `suporte@baseerp.com` | leitura + emitir token de suporte |
| `financeiro@baseerp.com` | cobrança e bloqueio, **não** mexe em operadores |

Vale abrir `yooo.localhost:3333` para ver o segundo tenant: mesmo código, banco
separado, nenhum dado em comum.

### Token de suporte

O nível `platform` materializado: o operador entra no subdomínio do cliente
**sem existir como usuário lá**, com um token efêmero que carrega apenas as
ações `view` do catálogo. Cada emissão exige motivo e vira evento no histórico
do tenant.

```bash
POST /api/platform/tenants/:id/support-token   { "reason": "chamado 4711", "minutes": 15 }
```

## Camada de dados

### O conector

O núcleo nunca fala com um driver concreto; fala com `DatabaseConnection`
(`core/db/types.ts`). Suportar um banco novo é implementar `DatabaseDriver` e
registrá-lo:

```ts
registerDriver({
  name: 'mssql',
  displayName: 'SQL Server',
  dialect: mssqlDialect,          // aspas, placeholders, tipos, `now()`
  configFields: [...],            // o painel renderiza o formulário a partir disto
  capabilities: { canProvision: true, ... },
  isAvailable: async () => ...,   // o pacote está instalado?
  parseConfig, redactConfig, connect, provision,
});
```

Diferenças de sintaxe entre bancos ficam concentradas no `Dialect` — nunca
espalhadas pelos repositórios.

### Entidade → tipo, DDL e query

A entidade é a **única** fonte de verdade da forma da tabela:

```ts
export const financeEntries = defineEntity({
  table: 'finance_entries',
  columns: {
    id:         col.uuid().primaryKey().fill(newId),
    company_id: col.uuid().references('companies', 'id', 'cascade'),
    kind:       col.enum(['payable', 'receivable'] as const),
    amount:     col.decimal(14, 2),
    status:     col.enum(['open', 'settled', 'canceled'] as const).default("'open'", 'open'),
    created_at: col.timestamp().fill(() => new Date().toISOString()),
  },
  indexes: [{ columns: ['company_id', 'status'] }],
});
```

Dela saem, sem duplicação:

- o tipo do modelo — `Model<typeof financeEntries>`;
- o tipo do insert, com opcional só onde há default/fill/NULL — `Insert<...>`;
- o DDL da migration, renderizado por dialeto;
- a interface do banco para o Kysely.

A migration aponta para entidades, não descreve colunas:

```ts
{ id: '0003_demo_modules', description: '...', up: ({ ddl }) => ddl.create(financeEntries, partners) }
```

### Repository para CRUD, Kysely para o resto

```ts
// CRUD tipado
const repo = repository(ctx.db, financeEntries);
await repo.paginate({ company_id: id, status: 'open' }, { page: 1, orderBy: [...] });
await repo.insertMany(rows);          // um INSERT com vários VALUES por bloco

// consulta pesada
const qb = createQueryBuilder<TenantDatabase>(ctx.db);
await qb.selectFrom('companies as c')
  .innerJoin('accounts as a', 'a.id', 'c.account_id')
  .leftJoin('finance_entries as e', (j) => j.onRef('e.company_id', '=', 'c.id').on('e.status', '=', 'open'))
  .select((eb) => ['c.name', eb.fn.sum('e.amount').as('total')])
  .groupBy(['c.id', 'c.name'])
  .execute();
```

O Kysely roda por cima do **nosso** conector (`core/db/query.ts`): um `Dialect`
do Kysely delega para `DatabaseConnection`, então qualquer driver registrado
ganha consultas tipadas sem quebrar a multi-tenancy.

> **Cuidado real:** o `Repository` hidrata a linha pela entidade (boolean vira
> `boolean`, json vira objeto). O query builder devolve o que o driver entregou.
> Para colunas booleanas ou JSON vindas de um join, use `asBoolean` / `asJson`.

Transação pertence ao conector, não ao Kysely:

```ts
await ctx.db.transaction(async (tx) => {
  await repository(tx, roles).insert(...);
  await repository(tx, rolePermissions).insertMany(...);
});
```

### Por que não Prisma, Drizzle ou TypeORM

O requisito central é conectar **qualquer banco que tenha conector**, com o
tenant escolhendo o driver em runtime.

- **Prisma** fixa o `provider` em tempo de `prisma generate`; só a URL é
  trocável depois. Um cliente por dialeto quebraria o modelo.
- **Drizzle** define tabelas em `sqlite-core` **ou** `pg-core` — a mesma
  definição não serve aos dois. Encaixaria via `sqlite-proxy`/`pg-proxy`, mas
  exigiria gerar um schema por dialeto.
- **TypeORM/MikroORM** resolvem multi-tenancy com um DataSource por tenant, ao
  custo de impor o próprio ciclo de vida sobre o conector.

Como a entidade aqui é uma spec neutra, um emissor Drizzle (ou qualquer outro)
é um adaptador a mais em cima dela — sem tocar em modelo nem em migration.

## Estrutura

```
apps/api/src/
  config/env.ts              configuração por ambiente
  core/
    access/                  níveis, casamento de permissão, motor de decisão
    db/                      conector, dialetos, drivers, migrator, ponte Kysely
    model/                   coluna, entidade, DDL, repository
    http/                    decorators, contexto, pipeline, DTOs, erros
    security/                senha (scrypt), cifra de segredos, sessões
    tenancy/                 resolução de host, gerenciador de tenants
  db/
    control/                 entidades + migrations + seed do plano de controle
    tenant/                  entidades + migrations + roles de sistema
  modules/
    auth/  access/  org/  finance/  platform/  meta/
```

`modules/index.ts` é a lista de módulos ativos: importar um controller é o que
o registra, e o catálogo de permissões sai exatamente daí.

```
apps/web/src/app/
  core/                    plano (subdomínio), sessão, interceptor, guards, DTOs
    can.directive.ts       *appCan
    session.store.ts       permissões efetivas em signals
  features/
    auth/                  login (com atalhos de demonstração) e acesso negado
    tenant/                shell + telas do cliente
    platform/              shell + telas da operação
  shared/page.scss         estilos comuns das páginas
```

## Adicionando um módulo

```ts
@Controller({
  prefix: '/api/inventory',
  resource: 'inventory',
  title: 'Estoque',
  plane: 'tenant',
  tags: ['Estoque'],
})
export class InventoryController {
  @Get('/', { requiresCompany: true, summary: 'Lista itens' })
  async list(ctx: ActionContext) {
    return repository(ctx.db, items).findMany({ company_id: ctx.scope.companyId! });
  }
}
```

Exporte a classe em `modules/index.ts`. As permissões `inventory.view`,
`inventory.create`… passam a existir no catálogo, aparecem na tela de roles e
na documentação — sem nenhum cadastro manual.

O handler não checa nada: quando ele roda, tenant, autenticação, escopo e
permissão já foram resolvidos.

## Comandos

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

| Comando | O que faz |
|---|---|
| `npm run db:migrate` | aplica migrations pendentes no controle e em todos os tenants |
| `npm run db:seed` | popula os dados de demonstração |
| `npm run db:reset` | apaga `apps/api/data/` e refaz tudo |

## Decisões que valem explicação

- **`core` importa entidades de `db`.** Poderia haver uma inversão de dependência
  aí; para um projeto de referência o custo de indireção não pagaria a leitura.
- **Auditoria em duas trilhas.** O que o cliente faz vai para `audit_log`, no
  banco dele. O que a plataforma faz vai para `tenant_events`, no banco de
  controle. O cliente não vê a operação, e a operação não precisa entrar no
  banco do cliente para saber o que houve.
- **Freio de força bruta em memória.** Em produção viraria Redis; aqui o ponto é
  mostrar em que lugar do fluxo a proteção entra.
- **Refresh token com rotação.** Reapresentar um token já rotacionado revoga a
  sessão inteira — só acontece quando alguém copiou o token.

## Front-end

Um bundle só. Qual painel abre é decidido pelo endereço, exatamente como na API:
`acme.localhost:4200` carrega a árvore de rotas do tenant, `localhost:4200`
carrega a da plataforma (`core/plane.ts` espelha a regra do back-end).

O `proxy.conf.json` do dev server encaminha `/api` com `changeOrigin: false` —
o `Host` original chega intacto ao Fastify, que é quem resolve o tenant.

### O menu não é uma lista fixa

`GET /api/auth/me` devolve as permissões **efetivas** já resolvidas pelo motor
para a empresa em contexto. O front só filtra:

```ts
readonly nav = computed(() =>
  NAV.filter((item) => !item.permissions || this.store.canAny(...item.permissions)),
);
```

Para trechos menores existe a diretiva `*appCan`:

```html
<button *appCan="'finance.settle'" fd-button glyph="accept">Dar baixa</button>
```

Esconder é cortesia com o usuário, não segurança — a rota continua protegida do
lado de lá, e a negativa do back-end aparece na tela com o texto original.

Trocar de empresa no seletor do topo recarrega as permissões: o menu pode mudar
na sua frente. O seletor também mostra **por que** você alcança aquela empresa
(`via Conta · Gestor de conta`).

### Telas

| Painel | Tela | O que demonstra |
|---|---|---|
| Tenant | Início | concessões do usuário, permissões efetivas, consolidado entre empresas |
| Tenant | Financeiro | ações que aparecem/somem conforme a role; negação `!finance.settle` na prática |
| Tenant | Usuários | conceder acesso e ver a guarda contra escalada recusar em tempo real |
| Tenant | Roles | expande `finance.*` para mostrar o que o curinga cobre de fato |
| Tenant | **Meus acessos** | o explicador: por que pôde/não pôde, e a matriz permissão × empresa |
| Tenant | Auditoria | trilha com as tentativas negadas |
| Plataforma | Tenants | criar (provisiona + migra + popula), bloquear, testar conexão, token de suporte |
| Plataforma | Cobrança | régua de inadimplência, com `dryRun` antes de suspender |
| Plataforma | Avisos | publica no painel dos clientes, global ou por tenant |
| Plataforma | Operadores | separação de poderes entre as roles do plano de controle |

Compare dois logins lado a lado: entre como `carla@acme.com` e como
`diego@acme.com`. Mesma empresa, mesma tela de financeiro — só que o Diego não
tem os botões de baixa e exclusão, porque a role dele nega as duas ações.

## Em construção

- Filtro de escopo empurrado para o SQL nas listagens grandes (hoje a
  visibilidade é decidida linha a linha após a consulta)
- Convite de usuário por e-mail em vez de senha definida na criação
- Edição de roles pela UI (a API já suporta; a tela hoje é somente leitura)
