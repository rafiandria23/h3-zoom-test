import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerModule } from '@nestjs/throttler';

import { CommonModule, envFilePaths, validateEnv } from '../modules/common';
import {
  apiConfig,
  dbConfig,
  redisConfig,
  redisConnectionOptions,
} from '../configs';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from '../modules/database/database.module';
import { ItemModule } from '../modules/item/item.module';
import { ITEM_SUBMIT_THROTTLER } from '../modules/item/item.constant';
import { RateLimitModule } from '../modules/rate-limit/rate-limit.module';
import { RedisThrottlerStorage } from '../modules/rate-limit/rate-limit.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      expandVariables: true,
      envFilePath: envFilePaths,
      load: [apiConfig, dbConfig, redisConfig],
      validate: validateEnv,
    }),

    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: redisConnectionOptions(config),
      }),
    }),

    // Applied per route with ThrottlerGuard, not globally: the SSE stream and
    // the list (which the web polls) stay unthrottled.
    ThrottlerModule.forRootAsync({
      imports: [RateLimitModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: [ITEM_SUBMIT_THROTTLER],
        storage,
      }),
    }),

    CommonModule,
    DatabaseModule,
    ItemModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidUnknownValues: true,
      }),
    },
    AppService,
  ],
})
export class AppModule {}
