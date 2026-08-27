/**
 * Espelho, no browser, da regra de subdominio do back-end.
 *
 * O front nao "escolhe" o tenant: ele descobre em qual esta pelo endereco, do
 * mesmo jeito que a API. Isso mantem os dois lados contando a mesma historia.
 */

export type Plane = 'control' | 'tenant';

const RESERVED = ['admin', 'platform', 'www', 'api'];

export interface HostInfo {
  readonly plane: Plane;
  readonly slug: string | null;
  readonly host: string;
}

export function resolvePlane(hostname = window.location.hostname): HostInfo {
  const host = hostname.toLowerCase();

  if (host === 'localhost' || host === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return { plane: 'control', slug: null, host };
  }

  const labels = host.split('.');
  // Precisa de pelo menos <slug>.<dominio> para haver tenant.
  if (labels.length < 2) return { plane: 'control', slug: null, host };

  const slug = labels[0]!;
  if (RESERVED.includes(slug)) return { plane: 'control', slug: null, host };

  // `baseerp.com` sem subdominio tambem e plano de controle.
  const isApex = labels.length === 2 && !host.endsWith('.localhost');
  if (isApex) return { plane: 'control', slug: null, host };

  return { plane: 'tenant', slug, host };
}

export const HOST_INFO = resolvePlane();
