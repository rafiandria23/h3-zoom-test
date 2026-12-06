import _ from 'lodash';
import { type ConfigService, registerAs } from '@nestjs/config';
import type { RedisOptions } from 'bullmq';

import { RADIX } from '../modules/common/common.constant';

export const redisConfig = registerAs('redis', () => {
  const host = _.get(process, 'env.REDIS_HOST', '127.0.0.1');
  const port = Number.parseInt(_.get(process, 'env.REDIS_PORT', '6379'), RADIX);
  if (Number.isNaN(port)) {
    throw new TypeError('Invalid REDIS_PORT');
  }

  const user = _.get(process, 'env.REDIS_USER', 'rafiandria23');
  const password = _.get(process, 'env.REDIS_PASSWORD', 'rafiandria23');
  const dbIndex = Number.parseInt(
    _.get(process, 'env.REDIS_DB_INDEX', '0'),
    RADIX,
  );
  if (Number.isNaN(dbIndex)) {
    throw new TypeError('Invalid REDIS_DB_INDEX');
  }

  // ElastiCache with encryption in transit (always on for Serverless) needs it.
  const tls = _.get(process, 'env.REDIS_TLS', 'false') === 'true';

  return {
    host,
    port,
    user,
    password,
    dbIndex,
    tls,
  };
});

/**
 * ioredis options for every BullMQ connection (queue, worker, QueueEvents), so
 * they all authenticate the same way. An empty user or password sends no AUTH,
 * for a local Redis without ACL users.
 */
export function redisConnectionOptions(config: ConfigService): RedisOptions {
  return {
    host: config.getOrThrow<string>('redis.host'),
    port: config.getOrThrow<number>('redis.port'),
    db: config.getOrThrow<number>('redis.dbIndex'),
    username: config.get<string>('redis.user') || undefined,
    password: config.get<string>('redis.password') || undefined,
    tls: config.get<boolean>('redis.tls') ? {} : undefined,
  };
}
