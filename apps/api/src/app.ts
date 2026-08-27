import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import { config } from './config/env.js';
import { runMigrations } from './core/db/migrator.js';
import { connectFrom } from './core/db/registry.js';
import { DatabaseError, type DatabaseConnection } from './core/db/types.js';
import { HttpError } from './core/http/errors.js';
import { requestPipeline } from './core/http/pipeline.js';
import { buildPermissionCatalog, registerControllers } from './core/http/register.js';
import type { Runtime } from './core/runtime.js';
import { TenantManager } from './core/tenancy/manager.js';
import { controlMigrations } from './db/control/migrations.js';
import { tenantMigrations } from './db/tenant/migrations.js';

// Importar os modulos e o que dispara os decorators e monta o catalogo.
import './modules/index.js';

export interface BuiltApp {
  readonly app: FastifyInstance;
  readonly control: DatabaseConnection;
  readonly tenants: TenantManager;
}

export async function buildApp(): Promise<BuiltApp> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport: config.isProduction
        ? undefined
        : { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
    },
    trustProxy: true,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: true } },
  });

  /* ---------------- banco de controle ---------------- */

  const control = await connectFrom(config.controlDatabase);
  const report = await runMigrations(control, controlMigrations, (message) => app.log.info(message));
  if (report.applied.length > 0) {
    app.log.info(`banco de controle: ${report.applied.length} migration(s) aplicada(s)`);
  }

  const tenants = new TenantManager(control, {
    appSecret: config.appSecret,
    tenantMigrations,
    log: (message) => app.log.debug(message),
  });

  const catalog = buildPermissionCatalog();

  const runtime: Runtime = { config, control, tenants, catalog, log: app.log };
  app.decorate('runtime', runtime);

  /* ---------------- plugins ---------------- */

  await app.register(cors, {
    // Cada tenant tem o proprio subdominio, entao a origem e dinamica.
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const allowed =
        config.corsOrigins.includes(origin) ||
        new RegExp(`^https?://([a-z0-9-]+\.)*${config.rootDomain.replace(/\./g, '\.')}(:\d+)?$`).test(origin) ||
        (!config.isProduction && /^https?:\/\/([a-z0-9-]+\.)*localhost(:\d+)?$/.test(origin));
      callback(null, allowed);
    },
    credentials: true,
    exposedHeaders: ['x-company-id', 'x-account-id'],
  });

  await app.register(jwt, { secret: config.jwtSecret });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'BaseERP API',
        version: '0.1.0',
        description: [
          'Showroom de modelos de acesso para um ERP multi-tenant.',
          '',
          'Cada rota nasce de um metodo de controller, e a permissao exigida e a juncao',
          '`recurso.acao`. O catalogo completo vive em `GET /api/meta/permissions`.',
        ].join('\n'),
      },
      servers: [
        { url: `http://localhost:${config.port}`, description: 'Plano de controle (plataforma)' },
        { url: `http://acme.localhost:${config.port}`, description: 'Plano de tenant (subdominio)' },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  });

  const scalar = await import('@scalar/fastify-api-reference');
  await app.register(scalar.default, { routePrefix: '/docs' });

  await app.register(requestPipeline);

  /* ---------------- rotas ---------------- */

  registerControllers(app);

  app.get('/', async () => ({
    name: 'BaseERP API',
    docs: '/docs',
    permissions: '/api/meta/permissions',
    routes: '/api/meta/routes',
    plane: 'informado pelo subdominio da requisicao',
  }));

  /* ---------------- erros ---------------- */

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, error.message);
      return reply.code(error.statusCode).send(error.toJSON());
    }

    if (error instanceof DatabaseError) {
      const dbError: DatabaseError = error;
      request.log.error({ err: dbError, sql: dbError.sql }, 'falha de banco');
      return reply.code(503).send({
        error: { code: 'database_error', message: 'Falha ao acessar o banco de dados.' },
      });
    }

    if (error.validation) {
      return reply.code(400).send({
        error: { code: 'validation_error', message: error.message, details: error.validation },
      });
    }

    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error({ err: error }, 'erro nao tratado');
    return reply.code(status).send({
      error: {
        code: 'internal_error',
        message: status >= 500 ? 'Erro interno.' : error.message,
      },
    });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      error: {
        code: 'not_found',
        message: `Rota ${request.method} ${request.url} nao existe neste plano (${request.plane}).`,
      },
    }),
  );

  app.addHook('onClose', async () => {
    await tenants.close();
    await control.close();
  });

  return { app, control, tenants };
}
