import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { hashPassword } from '../../core/security/crypto.js';
import { revokeAllForUser } from '../../core/security/session.js';
import { users } from '../../db/tenant/entities.js';
import type { UserDto } from './access.dto.js';
import { findUser, listUsers } from './access.repository.js';

interface UserPayload {
  name?: string;
  email?: string;
  password?: string;
  status?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Controller({
  prefix: '/api/access/users',
  resource: 'access.users',
  title: 'Usuarios do tenant',
  plane: 'tenant',
  minLevel: 'account',
  tags: ['Controle de acesso'],
})
export class UsersController {
  @Get('/', {
    summary: 'Lista usuarios e suas concessoes',
    description:
      'A lista e filtrada pelo proprio motor de permissoes: um gestor de conta so ve os usuarios cujas concessoes caem dentro do escopo dele.',
  })
  async list(ctx: ActionContext) {
    const all = await listUsers(ctx.db, ctx.query.search);
    const visible: UserDto[] = [];

    for (const user of all) {
      const reachable = [];
      for (const grant of user.grants) {
        const decision = await ctx.explain('access.users.view', {
          accountId: grant.level === 'account' ? grant.scopeId : null,
          companyId: grant.level === 'company' ? grant.scopeId : null,
        });
        if (decision.allowed) reachable.push(grant);
      }
      // Usuario ainda sem nenhuma concessao aparece para todos: e o estado em
      // que ele acabou de ser criado e precisa receber acesso.
      if (reachable.length > 0 || user.grants.length === 0) {
        visible.push({ ...user, grants: reachable });
      }
    }

    return { users: visible, total: visible.length };
  }

  @Get('/:id', { summary: 'Detalha um usuario' })
  async detail(ctx: ActionContext) {
    const user = await findUser(ctx.db, ctx.params.id!);
    if (!user) throw notFound('Usuario nao encontrado.');
    return user;
  }

  @Post('/', {
    successStatus: 201,
    summary: 'Cria um usuario, ainda sem nenhum acesso',
    description: 'O acesso e sempre explicito: recem-criado, o usuario entra no sistema e nao enxerga nada.',
  })
  async create(ctx: ActionContext<UserPayload>) {
    const name = ctx.body.name?.trim();
    const email = ctx.body.email?.trim().toLowerCase();
    const password = ctx.body.password ?? '';

    if (!name || !email) throw badRequest('Informe name e email.');
    if (!EMAIL_PATTERN.test(email)) throw badRequest('Email invalido.');
    if (password.length < 8) throw badRequest('A senha precisa ter ao menos 8 caracteres.');

    const repo = repository(ctx.db, users);
    if (await repo.findOne({ email })) throw conflict('Ja existe um usuario com este email neste tenant.');

    const created = await repo.insert({
      email,
      name,
      password_hash: await hashPassword(password),
      status: 'active',
    });

    await ctx.audit('access.users.create', { userId: created.id, email });
    return findUser(ctx.db, created.id);
  }

  @Put('/:id', { summary: 'Atualiza nome, email ou situacao do usuario' })
  async update(ctx: ActionContext<UserPayload>) {
    const repo = repository(ctx.db, users);
    const user = await repo.findById(ctx.params.id!);
    if (!user) throw notFound('Usuario nao encontrado.');

    const email = ctx.body.email?.trim().toLowerCase() ?? user.email;
    if (!EMAIL_PATTERN.test(email)) throw badRequest('Email invalido.');

    const status = ctx.body.status ?? user.status;
    if (status !== 'active' && status !== 'inactive') throw badRequest('Situacao deve ser active ou inactive.');

    await repo.update(user.id, {
      name: ctx.body.name?.trim() ?? user.name,
      email,
      status,
      updated_at: new Date().toISOString(),
    });

    // Desativar sem derrubar as sessoes deixaria o usuario logado ate o token expirar.
    if (status === 'inactive') await revokeAllForUser(ctx.db, 'tenant', user.id);

    await ctx.audit('access.users.update', { userId: user.id, status });
    return findUser(ctx.db, user.id);
  }

  @Post('/:id/password', {
    action: 'reset-password',
    successStatus: 204,
    summary: 'Define uma nova senha e derruba as sessoes ativas',
  })
  async resetPassword(ctx: ActionContext<{ password?: string }>) {
    const repo = repository(ctx.db, users);
    const user = await repo.findById(ctx.params.id!);
    if (!user) throw notFound('Usuario nao encontrado.');

    const password = ctx.body.password ?? '';
    if (password.length < 8) throw badRequest('A senha precisa ter ao menos 8 caracteres.');

    await repo.update(user.id, {
      password_hash: await hashPassword(password),
      updated_at: new Date().toISOString(),
    });
    await revokeAllForUser(ctx.db, 'tenant', user.id);

    await ctx.audit('access.users.reset-password', { userId: user.id });
    return null;
  }

  @Delete('/:id/sessions', {
    action: 'revoke-sessions',
    summary: 'Encerra todas as sessoes do usuario',
  })
  async revokeSessions(ctx: ActionContext) {
    const user = await repository(ctx.db, users).findById(ctx.params.id!);
    if (!user) throw notFound('Usuario nao encontrado.');

    const revoked = await revokeAllForUser(ctx.db, 'tenant', user.id);
    await ctx.audit('access.users.revoke-sessions', { userId: user.id, revoked });
    return { revoked };
  }
}
