import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_PLATFORM_SUBDOMAINS, isValidSlug, resolveHost } from './host.js';

const options = {
  rootDomain: 'baseerp.com',
  platformSubdomains: [...DEFAULT_PLATFORM_SUBDOMAINS],
  allowHeaderOverride: false,
};

describe('resolveHost', () => {
  it('subdominio vira slug de tenant', () => {
    assert.deepEqual(resolveHost('yooo.baseerp.com', options), {
      plane: 'tenant',
      host: 'yooo.baseerp.com',
      slug: 'yooo',
    });
  });

  it('dominio raiz e subdominios reservados caem no plano de controle', () => {
    assert.equal(resolveHost('baseerp.com', options).plane, 'control');
    assert.equal(resolveHost('admin.baseerp.com', options).plane, 'control');
    assert.equal(resolveHost('www.baseerp.com', options).plane, 'control');
    assert.equal(resolveHost('api.baseerp.com', options).plane, 'control');
  });

  it('ignora a porta', () => {
    const resolution = resolveHost('acme.baseerp.com:3333', options);
    assert.equal(resolution.plane === 'tenant' && resolution.slug, 'acme');
  });

  it('funciona em desenvolvimento com .localhost', () => {
    const resolution = resolveHost('acme.localhost:4200', options);
    assert.equal(resolution.plane === 'tenant' && resolution.slug, 'acme');
    assert.equal(resolveHost('localhost:4200', options).plane, 'control');
  });

  it('usa o ultimo rotulo quando ha subdominio aninhado', () => {
    const resolution = resolveHost('app.acme.baseerp.com', options);
    assert.equal(resolution.plane === 'tenant' && resolution.slug, 'acme');
  });

  it('dominio desconhecido nao vira tenant', () => {
    assert.equal(resolveHost('exemplo.com.br', options).plane, 'control');
    assert.equal(resolveHost(undefined, options).plane, 'control');
  });

  it('so aceita o header de override quando habilitado', () => {
    const off = resolveHost('localhost', options, 'acme');
    assert.equal(off.plane, 'control');

    const on = resolveHost('localhost', { ...options, allowHeaderOverride: true }, 'acme');
    assert.equal(on.plane === 'tenant' && on.slug, 'acme');
  });
});

describe('isValidSlug', () => {
  it('aceita rotulos de dns validos', () => {
    assert.equal(isValidSlug('acme'), true);
    assert.equal(isValidSlug('acme-industrias'), true);
    assert.equal(isValidSlug('a1'), true);
  });

  it('recusa o que nao vira subdominio', () => {
    assert.equal(isValidSlug('-acme'), false);
    assert.equal(isValidSlug('acme-'), false);
    assert.equal(isValidSlug('ACME'), false);
    assert.equal(isValidSlug('acme.com'), false);
    assert.equal(isValidSlug('a'), false);
    assert.equal(isValidSlug('acme--x'), false);
  });
});
