import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';

import { redisConnectionOptions } from '../../configs';

import {
  RATE_LIMIT_INCREMENT_SCRIPT,
  RATE_LIMIT_KEY_PREFIX,
} from './rate-limit.constant';

// The record type isn't exported from the package root.
type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

const toSeconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

/**
 * @nestjs/throttler storage in Redis, so every API instance counts against
 * the same limit (the default in-memory storage is per process).
 */
@Injectable()
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnModuleDestroy
{
  private readonly redis: Redis;

  constructor(config: ConfigService) {
    this.redis = new Redis({
      ...redisConnectionOptions(config),
      keyPrefix: RATE_LIMIT_KEY_PREFIX,
    });
  }

  public async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const base = `${throttlerName}:${key}`;
    const [hits, windowMs, blockMs] = (await this.redis.eval(
      RATE_LIMIT_INCREMENT_SCRIPT,
      2,
      `${base}:hits`,
      `${base}:block`,
      ttl,
      limit,
      blockDuration,
    )) as [number, number, number];

    return {
      totalHits: hits,
      timeToExpire: toSeconds(windowMs),
      isBlocked: blockMs > 0,
      timeToBlockExpire: toSeconds(blockMs),
    };
  }

  public async onModuleDestroy() {
    await this.redis.quit();
  }
}
