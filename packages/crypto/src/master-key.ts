import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { MASTER_KEY_BYTES } from './aes-gcm';
import { SecretCryptoError } from './errors';

/**
 * Master key resolution order:
 *   1. MOCKFORGE_MASTER_KEY environment variable (base64 / base64url, 32 bytes)
 *   2. Key file (default: ~/.mockforge/master.key), read or, if absent and
 *      allowed, generated with mode 0600.
 *
 * The zero-configuration path (auto-generated key file) keeps the local app
 * usable out of the box while never persisting plaintext secrets.
 */

export const DEFAULT_MASTER_KEY_FILE = join(homedir(), '.mockforge', 'master.key');

export interface MasterKeyResolution {
  key: Buffer;
  source: 'environment' | 'file' | 'newly-generated';
  keyFile: string | null;
}

export function generateMasterKey(): Buffer {
  return randomBytes(MASTER_KEY_BYTES);
}

/** Decodes a base64/base64url master key and enforces the exact byte length. */
export function decodeMasterKey(raw: string): Buffer {
  const normalized = raw.trim().replace(/-/g, '+').replace(/_/g, '/');
  const key = Buffer.from(normalized, 'base64');
  if (key.length !== MASTER_KEY_BYTES) {
    throw new SecretCryptoError(
      'INVALID_MASTER_KEY',
      `Master key must decode to exactly ${MASTER_KEY_BYTES} bytes (received ${key.length}). Generate one with: openssl rand -base64 32`,
    );
  }
  return key;
}

export interface ResolveMasterKeyOptions {
  /** Value of MOCKFORGE_MASTER_KEY (may be undefined or blank). */
  envValue?: string;
  /** Explicit key file path; defaults to DEFAULT_MASTER_KEY_FILE. */
  keyFile?: string;
  /** Generate + persist a new key file when none exists. Default true. */
  createIfMissing?: boolean;
}

export function resolveMasterKey(options: ResolveMasterKeyOptions = {}): MasterKeyResolution {
  const envValue = options.envValue?.trim();
  if (envValue !== undefined && envValue.length > 0) {
    return { key: decodeMasterKey(envValue), source: 'environment', keyFile: null };
  }

  const keyFile =
    options.keyFile !== undefined && options.keyFile.trim().length > 0
      ? options.keyFile.trim()
      : DEFAULT_MASTER_KEY_FILE;

  if (existsSync(keyFile)) {
    const raw = readFileSync(keyFile, 'utf8').trim();
    if (raw.length === 0) {
      throw new SecretCryptoError('INVALID_MASTER_KEY', `Master key file ${keyFile} exists but is empty.`);
    }
    return { key: decodeMasterKey(raw), source: 'file', keyFile };
  }

  if (options.createIfMissing ?? true) {
    const key = generateMasterKey();
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, `${key.toString('base64')}\n`, { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(keyFile, 0o600);
    } catch {
      // POSIX modes are not enforced on Windows; best effort only.
    }
    return { key, source: 'newly-generated', keyFile };
  }

  throw new SecretCryptoError(
    'MASTER_KEY_MISSING',
    `No master key available. Set MOCKFORGE_MASTER_KEY or create the key file ${keyFile}.`,
  );
}
