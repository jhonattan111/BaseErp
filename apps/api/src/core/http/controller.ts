import type { AccessLevel } from '../access/levels.js';
import { DEFAULT_ACTION_BY_METHOD, buildPermission, type Permission } from '../access/permission.js';
import type { ActionContext } from './context.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Em qual banco a rota opera.
 *   control -> banco principal (plataforma: tenants, cobranca, avisos)
 *   tenant  -> banco do tenant resolvido pelo subdominio
 *   any     -> serve nos dois planos (login, health, catalogo de permissoes)
 */
export type Plane = 'control' | 'tenant' | 'any';

export interface ControllerOptions {
  /** Prefixo da rota. Ex.: `/finance`. */
  readonly prefix: string;
  /**
   * Recurso do catalogo de permissoes. Se omitido, deriva do prefixo:
   * `/finance/entries` -> `finance.entries`.
   */
  readonly resource?: string;
  readonly title: string;
  readonly description?: string;
  readonly plane?: Plane;
  /** Nivel minimo exigido por todas as acoes deste controller. */
  readonly minLevel?: AccessLevel;
  readonly tags?: readonly string[];
}

export interface ActionOptions {
  /** Nome da acao. Se omitido, deriva do verbo: GET->view, POST->create, PUT/PATCH->update, DELETE->delete. */
  readonly action?: string;
  readonly summary?: string;
  readonly description?: string;
  /** Rota aberta: nao exige autenticacao nem permissao (login, health). */
  readonly public?: boolean;
  /** Rota autenticada mas sem permissao especifica (ex.: /me). */
  readonly authenticatedOnly?: boolean;
  readonly minLevel?: AccessLevel;
  /** Exige que a requisicao aponte uma empresa (header x-company-id). */
  readonly requiresCompany?: boolean;
  readonly schema?: Record<string, unknown>;
  readonly successStatus?: number;
}

export interface ActionMetadata extends ActionOptions {
  readonly method: HttpMethod;
  readonly path: string;
  readonly handlerName: string;
  /** Preenchido na consolidacao: `resource.action`. */
  permission: Permission | null;
  resolvedAction: string;
}

export interface ControllerMetadata extends ControllerOptions {
  readonly target: new (...args: never[]) => object;
  readonly resource: string;
  readonly plane: Plane;
  readonly actions: ActionMetadata[];
}

const pendingActions = new WeakMap<object, ActionMetadata[]>();
const controllers: ControllerMetadata[] = [];

function deriveResource(prefix: string): string {
  const segments = prefix.split('/').filter(Boolean);
  // `/api` e ruido de transporte, nao faz parte do nome do recurso.
  if (segments[0] === 'api') segments.shift();
  return segments
    .filter((segment) => !segment.startsWith(':'))
    .map((segment) => segment.replace(/[^a-zA-Z0-9_-]/g, ''))
    .join('.');
}

export function Route(method: HttpMethod, path: string, options: ActionOptions = {}): MethodDecorator {
  return (target, propertyKey) => {
    const list = pendingActions.get(target) ?? [];
    list.push({
      ...options,
      method,
      path,
      handlerName: String(propertyKey),
      permission: null,
      resolvedAction: options.action ?? DEFAULT_ACTION_BY_METHOD[method] ?? 'execute',
    });
    pendingActions.set(target, list);
  };
}

export const Get = (path = '/', options: ActionOptions = {}) => Route('GET', path, options);
export const Post = (path = '/', options: ActionOptions = {}) => Route('POST', path, options);
export const Put = (path = '/', options: ActionOptions = {}) => Route('PUT', path, options);
export const Patch = (path = '/', options: ActionOptions = {}) => Route('PATCH', path, options);
export const Delete = (path = '/', options: ActionOptions = {}) => Route('DELETE', path, options);

export function Controller(options: ControllerOptions): ClassDecorator {
  return (target) => {
    const ctor = target as unknown as new (...args: never[]) => object;
    const actions = pendingActions.get(ctor.prototype) ?? [];
    const resource = options.resource ?? deriveResource(options.prefix);

    for (const action of actions) {
      action.permission =
        action.public || action.authenticatedOnly ? null : buildPermission(resource, action.resolvedAction);
    }

    controllers.push({
      ...options,
      target: ctor,
      resource,
      plane: options.plane ?? 'tenant',
      actions: actions.sort((a, b) => a.path.localeCompare(b.path)),
    });
  };
}

export function getControllers(): readonly ControllerMetadata[] {
  return controllers;
}

/**
 * Assinatura de todo handler de acao. O `any` e proposital: cada handler
 * refina o contexto com os seus proprios tipos de body, params e query.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionHandler = (ctx: ActionContext<any, any, any>) => Promise<unknown> | unknown;

export function joinPath(prefix: string, path: string): string {
  const left = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (path === '/' || path === '') return left || '/';
  const right = path.startsWith('/') ? path : `/${path}`;
  return `${left}${right}`;
}
