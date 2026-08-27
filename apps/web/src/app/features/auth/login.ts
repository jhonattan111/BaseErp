import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ButtonModule } from '@fundamental-ngx/core/button';
import { FormModule } from '@fundamental-ngx/core/form';
import { IconModule } from '@fundamental-ngx/core/icon';
import { MessageStripModule } from '@fundamental-ngx/core/message-strip';
import { TitleModule } from '@fundamental-ngx/core/title';
import { ApiFailure } from '../../core/api';
import { HOST_INFO } from '../../core/plane';
import { SessionStore } from '../../core/session.store';

interface DemoAccount {
  email: string;
  password: string;
  level: string;
  note: string;
}

/** Atalhos de demonstracao - o showroom precisa ser experimentavel em um clique. */
const TENANT_DEMO: DemoAccount[] = [
  { email: 'ana@acme.com', password: 'Senha@123', level: 'Tenant', note: 'alcanca as 3 empresas' },
  { email: 'bruno@acme.com', password: 'Senha@123', level: 'Conta', note: 'so o Grupo Norte' },
  { email: 'carla@acme.com', password: 'Senha@123', level: 'Empresa', note: 'so a Norte Distribuidora' },
  { email: 'diego@acme.com', password: 'Senha@123', level: 'Empresa', note: 'sem dar baixa nem excluir' },
  { email: 'edu@acme.com', password: 'Senha@123', level: 'Conta', note: 'somente leitura, Grupo Sul' },
];

const PLATFORM_DEMO: DemoAccount[] = [
  { email: 'owner@baseerp.com', password: 'Plataforma@123', level: 'Plataforma', note: 'alcanca tudo' },
  { email: 'suporte@baseerp.com', password: 'Plataforma@123', level: 'Plataforma', note: 'leitura + suporte' },
  { email: 'financeiro@baseerp.com', password: 'Plataforma@123', level: 'Plataforma', note: 'cobranca e bloqueio' },
];

@Component({
  selector: 'app-login',
  imports: [FormsModule, ButtonModule, FormModule, IconModule, MessageStripModule, TitleModule],
  styleUrl: './login.scss',
  templateUrl: './login.html',
})
export class LoginPage {
  private readonly store = inject(SessionStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly host = HOST_INFO;
  readonly isPlatform = HOST_INFO.plane === 'control';
  readonly demoAccounts = this.isPlatform ? PLATFORM_DEMO : TENANT_DEMO;

  readonly email = signal('');
  readonly password = signal('');
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  async submit(): Promise<void> {
    if (this.busy()) return;
    this.error.set(null);
    this.busy.set(true);
    try {
      await this.store.login(this.email(), this.password());
      const redirect = this.route.snapshot.queryParamMap.get('redirect') ?? '/';
      await this.router.navigateByUrl(redirect);
    } catch (failure) {
      this.error.set(
        failure instanceof ApiFailure ? failure.message : 'Nao foi possivel entrar. Tente novamente.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  useDemo(account: DemoAccount): void {
    this.email.set(account.email);
    this.password.set(account.password);
    void this.submit();
  }
}
