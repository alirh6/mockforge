import { assertMasterKey, decryptSecret, encryptSecret, maskSecret } from './aes-gcm';

/**
 * Stateful convenience wrapper around the envelope primitives, bound to one
 * resolved master key. Services take a SecretBox via dependency injection so
 * key resolution stays a composition-root concern.
 */
export class SecretBox {
  private readonly masterKey: Uint8Array;

  constructor(masterKey: Uint8Array) {
    assertMasterKey(masterKey);
    this.masterKey = masterKey;
  }

  encryptSecret(plaintext: string, associatedData?: string): string {
    return encryptSecret(plaintext, this.masterKey, associatedData);
  }

  decryptSecret(envelope: string, associatedData?: string): string {
    return decryptSecret(envelope, this.masterKey, associatedData);
  }

  mask(secret: string): string {
    return maskSecret(secret);
  }
}
