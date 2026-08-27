/**
 * Resolucao de tenant por subdominio.
 *
 *   yooo.baseerp.com   -> tenant slug "yooo"
 *   admin.baseerp.com  -> plano de controle (plataforma)
 *   baseerp.com        -> plano de controle
 *   yooo.localhost     -> tenant "yooo" em desenvolvimento
 */

export type HostResolution =
  | { readonly plane: 'control'; readonly host: string }
  | { readonly plane: 'tenant'; readonly host: string; readonly slug: string };

export interface HostResolverOptions {
  /** Dominio raiz do produto, sem protocolo. Ex.: `baseerp.com`. */
  readonly rootDomain: string;
  /** Subdominios reservados que apontam para o plano de controle. */
  readonly platformSubdomains: readonly string[];
  /** Em dev, permite `x-tenant-slug` sobrescrever o host. */
  readonly allowHeaderOverride: boolean;
}

export const DEFAULT_PLATFORM_SUBDOMAINS = ['admin', 'platform', 'www', 'api'] as const;

// Rotulo de DNS valido, com no minimo dois caracteres: um slug de uma letra
// so seria colisivo demais em um namespace de tenants.
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes('--');
}

function stripPort(host: string): string {
  // Suporta IPv6 entre colchetes.
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  const index = host.lastIndexOf(':');
  return index === -1 ? host : host.slice(0, index);
}

export function resolveHost(
  rawHost: string | undefined,
  options: HostResolverOptions,
  headerSlug?: string,
): HostResolution {
  const host = stripPort((rawHost ?? '').trim().toLowerCase());

  if (options.allowHeaderOverride && headerSlug) {
    const slug = headerSlug.trim().toLowerCase();
    if (slug === '' || options.platformSubdomains.includes(slug)) return { plane: 'control', host };
    if (!isValidSlug(slug)) return { plane: 'control', host };
    return { plane: 'tenant', host, slug };
  }

  const root = options.rootDomain.toLowerCase();
  if (host === '' || host === root || host === 'localhost' || host === '127.0.0.1' || host.startsWith('[')) {
    return { plane: 'control', host };
  }

  const suffix = `.${root}`;
  let label: string | null = null;

  if (host.endsWith(suffix)) {
    label = host.slice(0, -suffix.length);
  } else if (host.endsWith('.localhost')) {
    label = host.slice(0, -'.localhost'.length);
  }

  if (label === null) return { plane: 'control', host };

  // Apenas o primeiro rotulo importa: `app.yooo.baseerp.com` continua sendo "yooo".
  const parts = label.split('.');
  const slug = parts[parts.length - 1] ?? '';

  if (slug === '' || options.platformSubdomains.includes(slug) || !isValidSlug(slug)) {
    return { plane: 'control', host };
  }

  return { plane: 'tenant', host, slug };
}
