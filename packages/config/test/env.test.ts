import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadAppEnv } from '../src/index';

describe('loadAppEnv', () => {
  it('applies defaults for an empty environment', () => {
    const env = loadAppEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.DATABASE_URL).toBe('file:./dev.db');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.MOCKFORGE_MASTER_KEY).toBeUndefined();
  });

  it('treats blank strings as unset so defaults kick in', () => {
    const env = loadAppEnv({ MOCKFORGE_MASTER_KEY: '   ', LOG_LEVEL: '' });
    expect(env.MOCKFORGE_MASTER_KEY).toBeUndefined();
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('passes through valid values', () => {
    const env = loadAppEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'file:/tmp/custom.db',
      MOCKFORGE_MASTER_KEY_FILE: '/secure/master.key',
      LOG_LEVEL: 'debug',
    });
    expect(env.NODE_ENV).toBe('production');
    expect(env.DATABASE_URL).toBe('file:/tmp/custom.db');
    expect(env.MOCKFORGE_MASTER_KEY_FILE).toBe('/secure/master.key');
    expect(env.LOG_LEVEL).toBe('debug');
  });

  it('rejects unknown LOG_LEVEL values with named issues', () => {
    expect(() => loadAppEnv({ LOG_LEVEL: 'verbose' })).toThrowError(EnvValidationError);
    try {
      loadAppEnv({ LOG_LEVEL: 'verbose' });
    } catch (cause) {
      const error = cause as EnvValidationError;
      expect(error.issues.some((issue) => issue.startsWith('LOG_LEVEL'))).toBe(true);
    }
  });
});
