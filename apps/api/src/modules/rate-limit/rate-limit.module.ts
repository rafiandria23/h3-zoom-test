import { Module } from '@nestjs/common';

import { RedisThrottlerStorage } from './rate-limit.service';

@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
export class RateLimitModule {}
