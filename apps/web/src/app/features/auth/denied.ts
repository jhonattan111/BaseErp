import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';

@Component({
  selector: 'app-denied',
  imports: [RouterLink, ButtonModule, MessageStripModule, TitleModule],
  template: `
    <div style="max-inline-size: 40rem; margin: 4rem auto; padding: 0 1.5rem; display: grid; gap: 1rem">
      <h1 fd-title [headerSize]="3">Acesso negado</h1>
      <fd-message-strip type="warning" [dismissible]="false">
        Seu perfil nao inclui
        <strong>{{ permission() || 'a permissao exigida' }}</strong>
        no escopo atual.
      </fd-message-strip>
      <p style="color: var(--sapContent_LabelColor); margin: 0">
        Isso costuma significar uma de duas coisas: a empresa selecionada no topo nao esta no alcance da sua
        concessao, ou a role que voce recebeu nao inclui essa acao. A pagina
        <a routerLink="/acessos">Meus acessos</a> mostra qual dos dois e o caso.
      </p>
      <div>
        <button fd-button fdType="emphasized" routerLink="/">Voltar ao inicio</button>
      </div>
    </div>
  `,
})
export class DeniedPage {
  private readonly route = inject(ActivatedRoute);
  permission = () => this.route.snapshot.queryParamMap.get('permission');
}
