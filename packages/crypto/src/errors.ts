export type SecretCryptoErrorCode =
  | 'INVALID_KEY'
  | 'INVALID_MASTER_KEY'
  | 'MASTER_KEY_MISSING'
  | 'MALFORMED_ENVELOPE'
  | 'UNSUPPORTED_VERSION'
  | 'DECRYPTION_FAILED';

export class SecretCryptoError extends Error {
  readonly code: SecretCryptoErrorCode;

  constructor(code: SecretCryptoErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SecretCryptoError';
    this.code = code;
  }
}
