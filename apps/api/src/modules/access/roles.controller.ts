import { ACCESS_LEVELS, LEVEL_LABEL } from '../../core/access/levels.js';
import type { ActionContext } from '../../core/http/context.js';
import { Controller, Delete, Get, Post, Put } from '../../core/http/controller.js';
import { badRequest, conflict, notFound } from '../../core/http/errors.js';
import { repository } from '../../core/model/repository.js';
import { rolePermissions, roles } from '../../db/tenant/entities.js';
import { findRole, findRoleBySlug, listRoles } from './access.repository.js';
import { assertCanDelegate, assertKnownPermissions, parseLevel } from './access.service.js';

interface RolePayload {
  slug?: string;
  name?: string;
  description?: string | null;
  maxLevel?: string;
  permissions?: string[];
}

/**
 * Roles do tenant: um nome para um conjunto de permissoes.
 *
 * As permissoes desta rota saem dos proprios verbos: `access.roles.view`,
 * `access.roles.create`, `access.roles.update`, `access.roles.delete`.
 */
@Controller({
  prefix: '/api/access/roles',
  resource: 'access.roles',
  title: 'Roles',
  plane: 'tenant',
  minLevel: 'account',
  tags: ['Controle de acesso'],
})
export class RolesController {
  @Get('/', { summary: 'Lista as roles do tenant com suas permissoes' })
  async list(ctx: ActionContext) {
    return {
      roles: await listRoles(ctx.db),
      levels: ACCESS_LEVELS.filter((level) => level !== 'platform').map((level) => ({
        level,
        label: LEVEL_LABEL[level],
      })),
      catalog: ctx.request.server.runtime.catalog,
    };
  }

  @Get('/:id', { summary: 'Detalha uma role' })
  async detail(ctx: ActionContext) {
    const role = await findRole(ctx.db, ctx.params.id!);
    if (!role) throw notFound('Role nao encontrada.');
    return role;
  }

  @Post('/', { successStatus: 201, summary: 'Cria uma role' })
  async create(ctx: ActionContext<RolePayload>) {
    const { slug, name, permissions = [] } = ctx.body;
    if (!slug || !name) throw badRequest('Informe slug e name.');
    if (!/^[a-z0-9-]+$/.test(slug)) throw badRequest('O slug aceita apenas letras minusculas, numeros e hifen.');

    const maxLevel = parseLevel(ctx.body.maxLevel ?? 'company');
    if (maxLevel === 'platform') throw badRequest('Roles de tenant nao alcancam o nivel plataforma.');

    assertKnownPermissions(ctx, permissions);
    // Criar a role ja e delegacao: ninguem empacota permissao que nao tem.
    await assertCanDelegate(ctx, { level: maxLevel, scopeId: null, permissions });

    if (await findRoleBySlug(ctx.db, slug)) throw conflict(`Ja existe uma role com o slug "${slug}".`);

    const created = await ctx.db.transaction(async (tx) => {
      const role = await repository(tx, roles).insert({
        slug,
        name,
        description: ctx.body.description ?? null,
        max_level: maxLevel,
        is_system: false,
      });
      await repository(tx, rolePermissions).insertMany(
        [...new Set(permissions)].map((permission) => ({ role_id: role.id, permission })),
      );
      return role;
    });

    await ctx.audit('access.roles.create', { roleId: created.id, slug, permissions });
    return findRole(ctx.db, created.id);
  }

  @Put('/:id', { summary: 'Atualiza nome, descricao e permissoes de uma role' })
  async update(ctx: ActionContext<RolePayload>) {
    const role = await findRole(ctx.db, ctx.params.id!);
    if (!role) throw notFound('Role nao encontrada.');
    if (role.isSystem) throw conflict('Roles de sistema nao podem ser editadas. Duplique-a para customizar.');

    const permissions = ctx.body.permissions ?? role.permissions;
    const maxLevel = ctx.body.maxLevel ? parseLevel(ctx.body.maxLevel) : role.maxLevel;
    if (maxLevel === 'platform') throw badRequest('Roles de tenant nao alcancam o nivel plataforma.');

    assertKnownPermissions(ctx, permissions);
    await assertCanDelegate(ctx, { level: maxLevel, scopeId: null, permissions });

    await ctx.db.transaction(async (tx) => {
      await repository(tx, roles).update(role.id, {
        name: ctx.body.name ?? role.name,
        description: ctx.body.description ?? role.description,
        max_level: maxLevel,
        updated_at: new Date().toISOString(),
      });
      await repository(tx, rolePermissions).deleteWhere({ role_id: role.id });
      await repository(tx, rolePermissions).insertMany(
        [...new Set(permissions)].map((permission) => ({ role_id: role.id, permission })),
      );
    });

    await ctx.audit('access.roles.update', { roleId: role.id, permissions });
    return findRole(ctx.db, role.id);
  }

  @Delete('/:id', { successStatus: 204, summary: 'Remove uma role sem concessoes ativas' })
  async remove(ctx: ActionContext) {
    const role = await findRole(ctx.db, ctx.params.id!);
    if (!role) throw notFound('Role nao encontrada.');
    if (role.isSystem) throw conflict('Roles de sistema nao podem ser removidas.');
    if (role.grantCount > 0) {
      throw conflict(`A role esta em uso por ${role.grantCount} concessao(oes). Remova-as antes.`);
    }

    await repository(ctx.db, roles).delete(role.id);
    await ctx.audit('access.roles.delete', { roleId: role.id, slug: role.slug });
    return null;
  }
}
