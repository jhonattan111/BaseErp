import { config } from './config/env.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const { app } = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info(`recebido ${signal}, encerrando...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });

  app.log.info(`plano de controle: http://localhost:${config.port}`);
  app.log.info(`plano de tenant:   http://<slug>.localhost:${config.port}`);
  app.log.info(`documentacao:      http://localhost:${config.port}/docs`);
  app.log.info(`catalogo:          http://localhost:${config.port}/api/meta/permissions`);
}

main().catch((error) => {
  console.error('falha ao iniciar a API:', error);
  process.exit(1);
});
