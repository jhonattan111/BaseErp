import { Directive, TemplateRef, ViewContainerRef, effect, inject, input } from '@angular/core';
import { SessionStore } from './session.store';

/**
 * Esconde um trecho de UI quando o usuario nao tem a permissao.
 *
 *   <button *appCan="'finance.settle'">Dar baixa</button>
 *   <a *appCan="['access.users.view', 'access.roles.view']">Acessos</a>
 *
 * A lista consultada e a de permissoes EFETIVAS, calculada pelo back-end para
 * a empresa em contexto. Esconder e cortesia com o usuario, nao seguranca: a
 * rota continua protegida do lado de la.
 */
@Directive({ selector: '[appCan]' })
export class CanDirective {
  private readonly store = inject(SessionStore);
  private readonly template = inject(TemplateRef<unknown>);
  private readonly container = inject(ViewContainerRef);
  private visible = false;

  readonly appCan = input.required<string | string[]>();

  constructor() {
    effect(() => {
      const required = this.appCan();
      const allowed = Array.isArray(required) ? this.store.canAny(...required) : this.store.can(required);

      if (allowed && !this.visible) {
        this.container.createEmbeddedView(this.template);
        this.visible = true;
      } else if (!allowed && this.visible) {
        this.container.clear();
        this.visible = false;
      }
    });
  }
}
