import { Controller, Get, Post } from '../../core/http/controller.js';
import type { ActionContext } from '../../core/http/context.js';
import { describePrincipal, login, logout, refresh } from './auth.service.js';

/**
 * Autenticacao. Serve nos dois planos: o subdominio decide contra qual banco
 * as credenciais sao conferidas.
 *
 *   acme.baseerp.com/api/auth/login  -> tabela `users` do banco do tenant acme
 *   admin.baseerp.com/api/auth/login -> tabela `platform_users` do banco de controle
 */
@Controller({
  prefix: '/api/auth',
  title: 'Autenticacao',
  plane: 'any',
  tags: ['Autenticacao'],
})
export class AuthController {
  @Post('/login', {
    public: true,
    summary: 'Autentica no plano indicado pelo subdominio',
  })
  async login(ctx: ActionContext<{ email: string; password: string }>) {
    return login(ctx.request.server, ctx.request, ctx.body);
  }

  @Post('/refresh', {
    public: true,
    summary: 'Rotaciona o refresh token e emite um novo access token',
  })
  async refresh(ctx: ActionContext<{ refreshToken: string }>) {
    return refresh(ctx.request.server, ctx.request, ctx.body?.refreshToken);
  }

  @Post('/logout', {
    public: true,
    successStatus: 204,
    summary: 'Revoga a sessao de refresh informada',
  })
  async logout(ctx: ActionContext<{ refreshToken?: string }>) {
    await logout(ctx.request.server, ctx.request, ctx.body?.refreshToken);
    return null;
  }

  @Get('/me', {
    authenticatedOnly: true,
    summary: 'Perfil, concessoes e permissoes efetivas no escopo atual',
    description:
      'A UI usa este retorno para montar o menu: `permissions` ja considera nivel, escopo e curingas.',
  })
  async me(ctx: ActionContext) {
    const catalog = ctx.request.server.runtime.catalog.map((entry) => entry.permission);
    return describePrincipal(ctx.principal, ctx.scope, ctx.request, catalog);
  }
}
