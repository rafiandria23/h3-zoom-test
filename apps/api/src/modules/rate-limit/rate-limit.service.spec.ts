jest.mock('ioredis', () => ({ Redis: jest.fn() }));

import { Redis } from 'ioredis';

import {
  RATE_LIMIT_INCREMENT_SCRIPT,
  RATE_LIMIT_KEY_PREFIX,
} from './rate-limit.constant';
import { RedisThrottlerStorage } from './rate-limit.service';

const MockRedis = Redis as unknown as jest.Mock;

function buildStorage(result: [number, number, number] = [1, 60_000, 0]) {
  const client = {
    eval: jest.fn().mockResolvedValue(result),
    quit: jest.fn().mockResolvedValue('OK'),
  };
  MockRedis.mockImplementation(() => client);
  const values: Record<string, unknown> = {
    'redis.host': 'redis',
    'redis.port': 6379,
    'redis.dbIndex': 0,
    'redis.user': 'app',
    'redis.password': 'secret',
    'redis.tls': false,
  };
  const config = {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => values[key],
  };
  return { storage: new RedisThrottlerStorage(config as never), client };
}

describe('RedisThrottlerStorage', () => {
  afterEach(() => MockRedis.mockReset());

  it('connects with the shared Redis options under its own key prefix', () => {
    buildStorage();

    expect(MockRedis).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'redis',
        username: 'app',
        password: 'secret',
        keyPrefix: RATE_LIMIT_KEY_PREFIX,
      }),
    );
  });

  it('runs the script on per-throttler hit and block keys', async () => {
    const { storage, client } = buildStorage();

    await storage.increment('ip-1', 60_000, 5, 30_000, 'default');

    expect(client.eval).toHaveBeenCalledWith(
      RATE_LIMIT_INCREMENT_SCRIPT,
      2,
      'default:ip-1:hits',
      'default:ip-1:block',
      60_000,
      5,
      30_000,
    );
  });

  it('reports hits and the window left in seconds while under the limit', async () => {
    const { storage } = buildStorage([3, 41_200, 0]);

    await expect(
      storage.increment('ip-1', 60_000, 5, 30_000, 'default'),
    ).resolves.toEqual({
      totalHits: 3,
      timeToExpire: 42,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });

  it('reports a block and when it lifts once over the limit', async () => {
    const { storage } = buildStorage([6, 30_000, 30_000]);

    await expect(
      storage.increment('ip-1', 60_000, 5, 30_000, 'default'),
    ).resolves.toMatchObject({ isBlocked: true, timeToBlockExpire: 30 });
  });

  it('closes its connection on shutdown', async () => {
    const { storage, client } = buildStorage();

    await storage.onModuleDestroy();

    expect(client.quit).toHaveBeenCalled();
  });
});
