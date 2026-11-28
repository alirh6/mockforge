import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { SecretCryptoError } from './errors';

/**
 * AES-256-GCM envelope encryption for secrets persisted locally (provider
 * API keys). Envelope format (dot-separated, base64url segments — the
 * version token itself must stay dot-free):
 *
 *   mfenc-v1.<iv>.<authTag>.<ciphertext>
 *
 * A random 96-bit IV is generated per encryption; the 128-bit auth tag makes
 * any tampering (or use of the wrong key / associated data) fail loudly
 * during decryption instead of yielding garbage.
 */

export const MASTER_KEY_BYTES = 32;
export const IV_BYTES = 12;
export const AUTH_TAG_BYTES = 16;
export const ENVELOPE_VERSION = 'mfenc-v1';

export function assertMasterKey(key: Uint8Array): void {
  if (key.length !== MASTER_KEY_BYTES) {
    throw new SecretCryptoError(
      'INVALID_KEY',
      `Master key must be exactly ${MASTER_KEY_BYTES} bytes for AES-256; received ${key.length}.`,
    );
  }
}

export function encryptSecret(plaintext: string, masterKey: Uint8Array, associatedData?: string): string {
  assertMasterKey(masterKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  if (associatedData !== undefined) {
    cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [ENVELOPE_VERSION, iv.toString('base64url'), authTag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptSecret(envelope: string, masterKey: Uint8Array, associatedData?: string): string {
  assertMasterKey(masterKey);

  const parts = envelope.split('.');
  if (parts.length !== 4) {
    throw new SecretCryptoError(
      'MALFORMED_ENVELOPE',
      'Encrypted secret envelope must contain 4 dot-separated segments (version.iv.tag.ciphertext).',
    );
  }
  const [version, ivPart, tagPart, ciphertextPart] = parts;
  if (version === undefined || ivPart === undefined || tagPart === undefined || ciphertextPart === undefined) {
    throw new SecretCryptoError('MALFORMED_ENVELOPE', 'Encrypted secret envelope contains empty segments.');
  }
  if (version !== ENVELOPE_VERSION) {
    throw new SecretCryptoError('UNSUPPORTED_VERSION', `Unsupported envelope version '${version}'.`);
  }

  const iv = Buffer.from(ivPart, 'base64url');
  const authTag = Buffer.from(tagPart, 'base64url');
  const ciphertext = Buffer.from(ciphertextPart, 'base64url');
  if (iv.length !== IV_BYTES) {
    throw new SecretCryptoError('MALFORMED_ENVELOPE', `IV must decode to ${IV_BYTES} bytes.`);
  }
  if (authTag.length !== AUTH_TAG_BYTES) {
    throw new SecretCryptoError('MALFORMED_ENVELOPE', `Auth tag must decode to ${AUTH_TAG_BYTES} bytes.`);
  }

  const decipher = createDecipheriv('aes-256-gcm', masterKey, iv);
  if (associatedData !== undefined) {
    decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  }
  decipher.setAuthTag(authTag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (cause) {
    throw new SecretCryptoError(
      'DECRYPTION_FAILED',
      'Authentication failed — the envelope was tampered with, or the master key / associated data does not match.',
      { cause },
    );
  }
}

/** Human-safe display form: keeps a short prefix and the last 4 characters. */
export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) {
    return '••••';
  }
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}
