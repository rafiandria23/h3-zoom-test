import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { redisConfig } from '../../configs';

import { RedisThrottlerStorage } from './rate-limit.service';

// Runs the Lua script against a real Redis, configured by the REDIS_* env.
// Skipped unless REDIS_INTEGRATION=true: CI's e2e job sets it once the
// Compose Redis is up; the unit job has no Redis.
const describeWithRedis =
  process.env.REDIS_INTEGRATION === 'true' ? describe : describe.skip;

describeWithRedis('RedisThrottlerStorage against Redis', () => {
  let storage: RedisThrottlerStorage;

  beforeAll(() => {
    const redis: Record<string, unknown> = redisConfig();
    const read = (key: string) => redis[key.replace('redis.', '')];
    storage = new RedisThrottlerStorage({
      get: read,
      getOrThrow: read,
    } as never);
  });

  afterAll(async () => {
    await storage.onModuleDestroy();
  });

  // A fresh key per case; leftovers expire with their window.
  const newKey = () => `integration-${randomUUID()}`;

  it('counts hits within the window', async () => {
    const key = newKey();

    const first = await storage.increment(key, 60_000, 3, 60_000, 'test');
    const second = await storage.increment(key, 60_000, 3, 60_000, 'test');

    expect(first).toEqual({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(second).toMatchObject({ totalHits: 2, isBlocked: false });
  });

  it('blocks the hit past the limit, and every hit while blocked', async () => {
    const key = newKey();
    await storage.increment(key, 60_000, 2, 30_000, 'test');
    await storage.increment(key, 60_000, 2, 30_000, 'test');

    const over = await storage.increment(key, 60_000, 2, 30_000, 'test');
    const again = await storage.increment(key, 60_000, 2, 30_000, 'test');

    expect(over).toMatchObject({ isBlocked: true, timeToBlockExpire: 30 });
    expect(again).toMatchObject({ isBlocked: true, totalHits: 3 });
  });

  it('restarts the count once the block lifts', async () => {
    const key = newKey();
    await storage.increment(key, 60_000, 1, 200, 'test');
    await storage.increment(key, 60_000, 1, 200, 'test');

    await sleep(300);
    const after = await storage.increment(key, 60_000, 1, 200, 'test');

    expect(after).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('opens a new window when the old one expires', async () => {
    const key = newKey();
    await storage.increment(key, 200, 5, 200, 'test');
    await storage.increment(key, 200, 5, 200, 'test');

    await sleep(300);
    const next = await storage.increment(key, 200, 5, 200, 'test');

    expect(next).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('counts each key and throttler separately', async () => {
    const key = newKey();
    await storage.increment(key, 60_000, 5, 60_000, 'test');

    const otherKey = await storage.increment(
      newKey(),
      60_000,
      5,
      60_000,
      'test',
    );
    const otherName = await storage.increment(key, 60_000, 5, 60_000, 'other');

    expect(otherKey.totalHits).toBe(1);
    expect(otherName.totalHits).toBe(1);
  });
});
