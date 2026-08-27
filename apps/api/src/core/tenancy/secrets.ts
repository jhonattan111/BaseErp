import { getDriver } from '../db/registry.js';
import { decryptSecret, encryptSecret, isEncrypted } from '../security/crypto.js';

/**
 * Cifra somente os campos que o driver declarou como `secret`.
 * Assim a senha do banco do tenant nunca fica em claro no banco de controle,
 * e o resto da configuracao continua legivel para diagnostico.
 */

function secretKeys(driverName: string): Set<string> {
  const driver = getDriver(driverName);
  return new Set(driver.configFields.filter((field) => field.type === 'secret').map((field) => field.key));
}

export function encryptConfig(config: Record<string, unknown>, appSecret: string): Record<string, unknown> {
  const driverName = String(config.driver ?? '');
  const keys = secretKeys(driverName);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] =
      keys.has(key) && typeof value === 'string' && value !== '' && !isEncrypted(value)
        ? encryptSecret(value, appSecret)
        : value;
  }
  return out;
}

export function decryptConfig(config: Record<string, unknown>, appSecret: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] = isEncrypted(value) ? decryptSecret(value, appSecret) : value;
  }
  return out;
}

/** Versao segura para trafegar pela API: segredos viram mascara. */
export function redactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const driverName = String(config.driver ?? '');
  let keys: Set<string>;
  try {
    keys = secretKeys(driverName);
  } catch {
    keys = new Set(['password', 'secret', 'token']);
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] = keys.has(key) && value ? '********' : value;
  }
  return out;
}
