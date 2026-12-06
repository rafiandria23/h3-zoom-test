import { apiConfig } from './api.config';
import { dbConfig } from './db.config';
import { redisConfig, redisConnectionOptions } from './redis.config';

const ENV_KEYS = [
  'API_HOST',
  'API_PORT',
  'API_TRUST_PROXY',
  'WEB_SCHEME',
  'WEB_HOST',
  'WEB_PORT',
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_USER',
  'REDIS_PASSWORD',
  'REDIS_DB_INDEX',
  'REDIS_TLS',
];

const saved = { ...process.env };

beforeEach(() => {
  // Start every case from the factory defaults, not the developer's .env.
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
});

afterAll(() => {
  process.env = saved;
});

describe('apiConfig', () => {
  it('falls back to the local defaults', () => {
    expect(apiConfig()).toEqual({
      host: '127.0.0.1',
      port: 3000,
      webScheme: 'http',
      webHost: '127.0.0.1',
      webPort: 4000,
      webUrl: 'http://127.0.0.1:4000',
      trustProxy: 0,
    });
  });

  it('reads the proxy hop count', () => {
    process.env.API_TRUST_PROXY = '2';

    expect(apiConfig().trustProxy).toBe(2);
  });

  it('rejects a negative proxy hop count', () => {
    process.env.API_TRUST_PROXY = '-1';

    expect(() => apiConfig()).toThrow(new TypeError('Invalid API_TRUST_PROXY'));
  });

  it('builds the CORS origin from the WEB_* variables', () => {
    Object.assign(process.env, {
      API_HOST: '0.0.0.0',
      API_PORT: '8080',
      WEB_SCHEME: 'https',
      WEB_HOST: 'app.example.com',
      WEB_PORT: '443',
    });

    expect(apiConfig()).toMatchObject({
      host: '0.0.0.0',
      port: 8080,
      webUrl: 'https://app.example.com:443',
    });
  });
});

describe('dbConfig', () => {
  it('falls back to the local defaults', () => {
    expect(dbConfig()).toEqual({
      host: '127.0.0.1',
      port: 5432,
      user: 'rafiandria23',
      password: 'rafiandria23',
      name: 'h3_zoom_test',
    });
  });

  it('reads overrides from the environment', () => {
    Object.assign(process.env, {
      DB_HOST: 'db',
      DB_PORT: '55432',
      DB_USER: 'u',
      DB_PASSWORD: 'p',
      DB_NAME: 'n',
    });

    expect(dbConfig()).toEqual({
      host: 'db',
      port: 55432,
      user: 'u',
      password: 'p',
      name: 'n',
    });
  });
});

describe('redisConfig', () => {
  it('falls back to the local defaults', () => {
    expect(redisConfig()).toEqual({
      host: '127.0.0.1',
      port: 6379,
      user: 'rafiandria23',
      password: 'rafiandria23',
      dbIndex: 0,
      tls: false,
    });
  });

  it('reads overrides from the environment', () => {
    Object.assign(process.env, {
      REDIS_HOST: 'redis',
      REDIS_PORT: '56379',
      REDIS_DB_INDEX: '3',
    });

    expect(redisConfig()).toMatchObject({
      host: 'redis',
      port: 56379,
      dbIndex: 3,
    });
  });
});

describe('redisConnectionOptions', () => {
  const configOf = (redis: Record<string, unknown>) =>
    ({
      get: (key: string) => redis[key.replace('redis.', '')],
      getOrThrow: (key: string) => redis[key.replace('redis.', '')],
    }) as never;

  it('authenticates with the configured user and password', () => {
    expect(redisConnectionOptions(configOf(redisConfig()))).toEqual({
      host: '127.0.0.1',
      port: 6379,
      db: 0,
      username: 'rafiandria23',
      password: 'rafiandria23',
    });
  });

  it('connects over TLS only when REDIS_TLS is "true"', () => {
    expect(redisConnectionOptions(configOf(redisConfig())).tls).toBeUndefined();

    process.env.REDIS_TLS = 'true';

    expect(redisConnectionOptions(configOf(redisConfig())).tls).toEqual({});
  });

  it('sends no AUTH when the user and password are empty', () => {
    Object.assign(process.env, { REDIS_USER: '', REDIS_PASSWORD: '' });

    expect(redisConnectionOptions(configOf(redisConfig()))).toMatchObject({
      username: undefined,
      password: undefined,
    });
  });
});

describe.each([
  ['API_PORT', () => apiConfig()],
  ['API_TRUST_PROXY', () => apiConfig()],
  ['WEB_PORT', () => apiConfig()],
  ['DB_PORT', () => dbConfig()],
  ['REDIS_PORT', () => redisConfig()],
  ['REDIS_DB_INDEX', () => redisConfig()],
])('%s', (key, load) => {
  it('throws a TypeError when it is not a number', () => {
    process.env[key] = 'not-a-number';

    expect(load).toThrow(new TypeError(`Invalid ${key}`));
  });
});
