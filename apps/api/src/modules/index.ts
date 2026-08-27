/**
 * Importar um controller e o que o registra.
 *
 * Os decorators rodam na avaliacao do modulo, alimentando o registro em
 * `core/http/controller.ts`. Este arquivo e, portanto, a lista de modulos
 * ativos do produto - e o catalogo de permissoes sai exatamente dela.
 */

export { AuthController } from './auth/auth.controller.js';
export { MetaController } from './meta/meta.controller.js';

export { AccessInsightController } from './access/insight.controller.js';
export { GrantsController } from './access/grants.controller.js';
export { RolesController } from './access/roles.controller.js';
export { UsersController } from './access/users.controller.js';

export { AccountsController } from './org/accounts.controller.js';
export { CompaniesController } from './org/companies.controller.js';
export { ContextController } from './org/context.controller.js';

export { FinanceController } from './finance/finance.controller.js';

export { PlatformAnnouncementsController, TenantNoticesController } from './platform/announcements.controller.js';
export { PlatformBillingController } from './platform/billing.controller.js';
export { PlatformOperatorsController } from './platform/operators.controller.js';
export { PlatformTenantsController } from './platform/tenants.controller.js';
