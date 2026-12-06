import path from 'node:path';

import { resolveEnvFilePaths, validateEnv, withTimeout } from './common.util';

describe('resolveEnvFilePaths', () => {
  const root = path.resolve(__dirname, '..', '..', '..', '..', '..');

  it('builds the development cascade by default', () => {
    expect(resolveEnvFilePaths(__dirname, 'development')).toEqual([
      path.join(root, '.env.development.local'),
      path.join(root, '.env.local'),
      path.join(root, '.env.development'),
      path.join(root, '.env'),
    ]);
  });

  it('honours an arbitrary mode name', () => {
    expect(resolveEnvFilePaths(__dirname, 'dev')).toEqual([
      path.join(root, '.env.dev.local'),
      path.join(root, '.env.local'),
      path.join(root, '.env.dev'),
      path.join(root, '.env'),
    ]);
  });

  it.each(['test', 'testing'])('skips .env.local for %s mode', (mode) => {
    expect(resolveEnvFilePaths(__dirname, mode)).toEqual([
      path.join(root, `.env.${mode}.local`),
      path.join(root, `.env.${mode}`),
      path.join(root, '.env'),
    ]);
  });

  it('resolves the workspace root from a nested cwd', () => {
    const paths = resolveEnvFilePaths(
      path.join(root, 'apps', 'api', 'src', 'app'),
      'development',
    );

    expect(paths.every((p) => p === path.join(root, path.basename(p)))).toBe(
      true,
    );
  });

  it('falls back to the cwd when no workspace root is found', () => {
    const fsRoot = path.parse(__dirname).root;

    expect(resolveEnvFilePaths(fsRoot, 'production')[0]).toBe(
      path.join(fsRoot, '.env.production.local'),
    );
  });
});

describe('validateEnv', () => {
  it('passes for a well-formed environment', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        LOG_LEVEL: 'info',
        API_PORT: '3000',
        WEB_SCHEME: 'http',
        WEB_HOST: '127.0.0.1',
        WEB_PORT: '4000',
        DB_PORT: '5432',
        REDIS_DB_INDEX: '0',
      }),
    ).not.toThrow();
  });

  it('passes for an empty environment (factories supply defaults)', () => {
    expect(() => validateEnv({})).not.toThrow();
  });

  it('coerces numeric strings to numbers', () => {
    const result = validateEnv({ DB_PORT: '5432' });

    expect(result.DB_PORT).toBe(5432);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => validateEnv({ NODE_ENV: 'prod' })).toThrow(
      /Invalid environment variables/,
    );
  });

  it('rejects an out-of-range port', () => {
    expect(() => validateEnv({ DB_PORT: '99999' })).toThrow(
      /Invalid environment variables/,
    );
  });

  it('rejects a non-numeric port', () => {
    expect(() => validateEnv({ API_PORT: 'abc' })).toThrow(
      /Invalid environment variables/,
    );
  });
});

describe('withTimeout', () => {
  afterEach(() => jest.useRealTimers());

  it('resolves with the value when the promise settles first', async () => {
    await expect(withTimeout(Promise.resolve(42), 1_000, 'late')).resolves.toBe(
      42,
    );
  });

  it('passes the promise rejection through', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('boom')), 1_000, 'late'),
    ).rejects.toThrow('boom');
  });

  it('rejects with the message once the time is up', async () => {
    jest.useFakeTimers();
    const result = withTimeout(new Promise(() => undefined), 1_000, 'late');
    const settled = expect(result).rejects.toThrow('late');

    await jest.advanceTimersByTimeAsync(1_000);

    await settled;
  });

  it('clears its timer when the promise wins', async () => {
    jest.useFakeTimers();

    await withTimeout(Promise.resolve('ok'), 1_000, 'late');

    expect(jest.getTimerCount()).toBe(0);
  });
});
