import { createQueryBuilder } from '../../core/db/query.js';
import type { ActionContext, AnyActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { camelize, omit } from '../../core/http/dto.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { hashPassword } from '../../core/security/crypto.js';
import { revokeAllForUser } from '../../core/security/session.js';
import {
  platformRolePermissions,
  platformRoles,
  platformUserRoles,
  platformUsers,
  type ControlDatabase,
} from '../../db/control/entities.js';
import type { OperatorDto } from './platform.dto.js';

interface OperatorPayload {
  name?: string;
  email?: string;
  password?: string;
  status?: string;
  roleSlugs?: string[];
}

interface PlatformRoleDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  permissions: string[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Operadores da plataforma. Vivem no banco de controle e atuam sempre no
 * nivel `platform` - por isso o cuidado extra: quem gerencia operadores
 * gerencia, na pratica, o produto inteiro.
 */
@Controller({
  prefix: '/api/platform/operators',
  resource: 'platform.operators',
  title: 'Operadores da plataforma',
  plane: 'control',
  minLevel: 'platform',
  tags: ['Plataforma'],
})
export class PlatformOperatorsController {
  private async describe(ctx: AnyActionContext, id: string): Promise<OperatorDto | null> {
    const user = await repository(ctx.control, platformUsers).findById(id);
    if (!user) return null;

    const qb = createQueryBuilder<ControlDatabase>(ctx.control);
    const roles = await qb
      .selectFrom('platform_user_roles as ur')
      .innerJoin('platform_roles as r', 'r.id', 'ur.role_id')
      .select(['r.id', 'r.slug', 'r.name'])
      .where('ur.user_id', '=', id)
      .orderBy('r.name')
      .execute();

    return { ...omit(camelize(user), 'passwordHash'), roles };
  }

  @Get('/', { summary: 'Lista operadores e suas roles' })
  async list(ctx: ActionContext) {
    const all = await repository(ctx.control, platformUsers).findMany(undefined, { orderBy: ['name'] });
    const operators: OperatorDto[] = [];
    for (const user of all) {
      const described = await this.describe(ctx, user.id);
      if (described) operators.push(described);
    }
    return { operators, total: operators.length };
  }

  @Get('/roles', { action: 'view', summary: 'Roles disponiveis no plano de controle' })
  async roles(ctx: ActionContext) {
    const qb = createQueryBuilder<ControlDatabase>(ctx.control);
    const rows = await qb
      .selectFrom('platform_roles as r')
      .leftJoin('platform_role_permissions as rp', 'rp.role_id', 'r.id')
      .select(['r.id', 'r.slug', 'r.name', 'r.description', 'rp.permission'])
      .orderBy('r.name')
      .execute();

    const byRole = new Map<string, PlatformRoleDto>();
    for (const row of rows) {
      const role = byRole.get(row.id) ?? {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        permissions: [],
      };
      if (row.permission) role.permissions.push(row.permission);
      byRole.set(row.id, role);
    }

    return { roles: [...byRole.values()] };
  }

  @Get('/permissions', { action: 'view', summary: 'Catalogo de permissoes do plano de controle' })
  async permissions(ctx: ActionContext) {
    const used = await repository(ctx.control, platformRolePermissions).findMany();
    return {
      catalog: ctx.request.server.runtime.catalog.filter((entry) => entry.resource.startsWith('platform.')),
      inUse: [...new Set(used.map((row) => row.permission))].sort(),
    };
  }

  @Post('/', { successStatus: 201, summary: 'Cria um operador' })
  async create(ctx: ActionContext<OperatorPayload>) {
    const name = ctx.body.name?.trim();
    const email = ctx.body.email?.trim().toLowerCase();
    const password = ctx.body.password ?? '';
    const roleSlugs = ctx.body.roleSlugs ?? [];

    if (!name || !email) throw badRequest('Informe name e email.');
    if (!EMAIL_PATTERN.test(email)) throw badRequest('Email invalido.');
    // Alcance de plataforma pede senha mais longa que a de um usuario de tenant.
    if (password.length < 10) throw badRequest('Operadores da plataforma exigem senha de ao menos 10 caracteres.');
    if (roleSlugs.length === 0) throw badRequest('Informe ao menos uma role.');

    const userRepo = repository(ctx.control, platformUsers);
    if (await userRepo.findOne({ email })) throw conflict('Ja existe um operador com este email.');

    const allRoles = await repository(ctx.control, platformRoles).findMany();
    const selected = allRoles.filter((role) => roleSlugs.includes(role.slug));
    if (selected.length !== roleSlugs.length) throw badRequest('Alguma role informada nao existe.');

    const created = await ctx.control.transaction(async (tx) => {
      const user = await repository(tx, platformUsers).insert({
        email,
        name,
        password_hash: await hashPassword(password),
        status: 'active',
      });
      await repository(tx, platformUserRoles).insertMany(
        selected.map((role) => ({ user_id: user.id, role_id: role.id })),
      );
      return user;
    });

    return this.describe(ctx, created.id);
  }

  @Put('/:id', { summary: 'Atualiza nome, situacao e roles de um operador' })
  async update(ctx: ActionContext<OperatorPayload>) {
    const userRepo = repository(ctx.control, platformUsers);
    const user = await userRepo.findById(ctx.params.id!);
    if (!user) throw notFound('Operador nao encontrado.');

    const status = ctx.body.status ?? user.status;
    if (status !== 'active' && status !== 'inactive') throw badRequest('Situacao deve ser active ou inactive.');
    if (status === 'inactive' && user.id === ctx.principal.id) {
      throw conflict('Voce nao pode desativar a si mesmo.');
    }

    const roleSlugs = ctx.body.roleSlugs;
    await ctx.control.transaction(async (tx) => {
      await repository(tx, platformUsers).update(user.id, {
        name: ctx.body.name?.trim() ?? user.name,
        status,
        updated_at: new Date().toISOString(),
      });

      if (roleSlugs) {
        const allRoles = await repository(tx, platformRoles).findMany();
        const selected = allRoles.filter((role) => roleSlugs.includes(role.slug));
        await repository(tx, platformUserRoles).deleteWhere({ user_id: user.id });
        await repository(tx, platformUserRoles).insertMany(
          selected.map((role) => ({ user_id: user.id, role_id: role.id })),
        );
      }
    });

    if (status === 'inactive') await revokeAllForUser(ctx.control, 'platform', user.id);
    return this.describe(ctx, user.id);
  }

  @Delete('/:id/sessions', { action: 'revoke-sessions', summary: 'Encerra as sessoes de um operador' })
  async revokeSessions(ctx: ActionContext) {
    const user = await repository(ctx.control, platformUsers).findById(ctx.params.id!);
    if (!user) throw notFound('Operador nao encontrado.');
    return { revoked: await revokeAllForUser(ctx.control, 'platform', user.id) };
  }
}
