import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ENVELOPE_VERSION,
  IV_BYTES,
  MASTER_KEY_BYTES,
  SecretBox,
  SecretCryptoError,
  decodeMasterKey,
  decryptSecret,
  encryptSecret,
  maskSecret,
  resolveMasterKey,
} from '../src/index';

const KEY = randomBytes(MASTER_KEY_BYTES);

function flipFirstChar(segment: string): string {
  return segment.startsWith('A') ? `B${segment.slice(1)}` : `A${segment.slice(1)}`;
}

function tamperEnvelope(envelope: string, segmentIndex: 1 | 2 | 3): string {
  const parts = envelope.split('.');
  expect(parts).toHaveLength(4);
  const segment = parts[segmentIndex];
  if (segment === undefined) {
    throw new Error('unexpected envelope shape');
  }
  const tampered = [...parts.slice(0, segmentIndex), flipFirstChar(segment), ...parts.slice(segmentIndex + 1)];
  return tampered.join('.');
}

describe('AES-256-GCM envelope encryption', () => {
  it('round-trips plaintext with associated data', () => {
    const envelope = encryptSecret('sk-abc123', KEY, 'aad-1');
    expect(envelope.startsWith(`${ENVELOPE_VERSION}.`)).toBe(true);
    expect(decryptSecret(envelope, KEY, 'aad-1')).toBe('sk-abc123');
  });

  it('round-trips unicode and empty plaintexts', () => {
    for (const plaintext of ['интервью ✓', '']) {
      const envelope = encryptSecret(plaintext, KEY);
      expect(decryptSecret(envelope, KEY)).toBe(plaintext);
    }
  });

  it('produces a distinct ciphertext per call (random IV)', () => {
    const a = encryptSecret('same-input', KEY);
    const b = encryptSecret('same-input', KEY);
    expect(a).not.toBe(b);
    const ivA = Buffer.from(a.split('.')[1] ?? '', 'base64url');
    const ivB = Buffer.from(b.split('.')[1] ?? '', 'base64url');
    expect(ivA).toHaveLength(IV_BYTES);
    expect(ivA.equals(ivB)).toBe(false);
  });

  it('rejects keys that are not exactly 32 bytes', () => {
    const shortKey = randomBytes(16);
    expect(() => encryptSecret('x', shortKey)).toThrowError(SecretCryptoError);
    try {
      encryptSecret('x', shortKey);
    } catch (cause) {
      expect((cause as SecretCryptoError).code).toBe('INVALID_KEY');
    }
  });

  it('fails with DECRYPTION_FAILED when the ciphertext is tampered', () => {
    const envelope = encryptSecret('secret', KEY, 'aad-1');
    expect(() => decryptSecret(tamperEnvelope(envelope, 3), KEY, 'aad-1')).toThrowError(SecretCryptoError);
    try {
      decryptSecret(tamperEnvelope(envelope, 3), KEY, 'aad-1');
    } catch (cause) {
      expect((cause as SecretCryptoError).code).toBe('DECRYPTION_FAILED');
    }
  });

  it('fails when the auth tag is tampered', () => {
    const envelope = encryptSecret('secret', KEY);
    expect(() => decryptSecret(tamperEnvelope(envelope, 2), KEY)).toThrowError(SecretCryptoError);
  });

  it('fails with a different key', () => {
    const envelope = encryptSecret('secret', KEY);
    expect(() => decryptSecret(envelope, randomBytes(MASTER_KEY_BYTES))).toThrowError(SecretCryptoError);
  });

  it('fails with mismatched associated data', () => {
    const envelope = encryptSecret('secret', KEY, 'aad-1');
    expect(() => decryptSecret(envelope, KEY, 'aad-2')).toThrowError(SecretCryptoError);
  });

  it('rejects malformed and unknown-version envelopes', () => {
    expect(() => decryptSecret('not-an-envelope', KEY)).toThrowError(SecretCryptoError);
    expect(() => decryptSecret('mfenc-v9.a.b.c', KEY)).toThrowError(SecretCryptoError);
    try {
      decryptSecret('mfenc-v9.a.b.c', KEY);
    } catch (cause) {
      expect((cause as SecretCryptoError).code).toBe('UNSUPPORTED_VERSION');
    }
  });
});

describe('maskSecret', () => {
  it('keeps a short prefix and the last four characters', () => {
    expect(maskSecret('sk-test-abcdef123456')).toBe('sk-••••3456');
  });

  it('fully masks short secrets', () => {
    expect(maskSecret('short')).toBe('••••');
  });
});

describe('master key resolution', () => {
  let keyDir: string;

  beforeEach(() => {
    keyDir = mkdtempSync(join(tmpdir(), 'mockforge-key-'));
  });

  afterEach(() => {
    rmSync(keyDir, { recursive: true, force: true });
  });

  it('prefers the environment value and validates its length', () => {
    const envKey = randomBytes(MASTER_KEY_BYTES).toString('base64');
    const resolved = resolveMasterKey({ envValue: envKey, keyFile: join(keyDir, 'unused.key') });
    expect(resolved.source).toBe('environment');
    expect(resolved.key).toHaveLength(MASTER_KEY_BYTES);
  });

  it('rejects an environment key that is not 32 bytes with actionable guidance', () => {
    expect(() => resolveMasterKey({ envValue: 'too-short' })).toThrowError(SecretCryptoError);
    try {
      resolveMasterKey({ envValue: 'too-short' });
    } catch (cause) {
      const error = cause as SecretCryptoError;
      expect(error.code).toBe('INVALID_MASTER_KEY');
      expect(error.message).toContain('openssl rand -base64 32');
    }
  });

  it('creates, persists, and re-reads a key file', () => {
    const keyFile = join(keyDir, 'nested', 'master.key');
    const first = resolveMasterKey({ keyFile });
    expect(first.source).toBe('newly-generated');

    const second = resolveMasterKey({ keyFile });
    expect(second.source).toBe('file');
    expect(second.key.equals(first.key)).toBe(true);
  });

  it('tolerates base64url characters and surrounding whitespace', () => {
    const raw = randomBytes(MASTER_KEY_BYTES).toString('base64url');
    const decoded = decodeMasterKey(`  ${raw}  `);
    expect(decoded).toHaveLength(MASTER_KEY_BYTES);
  });

  it('throws MASTER_KEY_MISSING when creation is disabled', () => {
    expect(() => resolveMasterKey({ keyFile: join(keyDir, 'absent.key'), createIfMissing: false })).toThrowError(
      SecretCryptoError,
    );
    try {
      resolveMasterKey({ keyFile: join(keyDir, 'absent.key'), createIfMissing: false });
    } catch (cause) {
      expect((cause as SecretCryptoError).code).toBe('MASTER_KEY_MISSING');
    }
  });
});

describe('SecretBox', () => {
  it('encrypts, decrypts, and masks through one bound key', () => {
    const box = new SecretBox(KEY);
    const envelope = box.encryptSecret('sk-rotate-me', 'mf:llm-config:cfg_1');
    expect(box.decryptSecret(envelope, 'mf:llm-config:cfg_1')).toBe('sk-rotate-me');
    expect(box.mask('sk-test-abcdef123456')).toBe('sk-••••3456');
  });
});
