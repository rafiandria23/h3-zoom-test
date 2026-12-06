import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { FileModule } from '../file/file.module';
import { DatabaseModule } from '../database/database.module';

import { ItemController } from './item.controller';
import { ItemService } from './item.service';
import { ItemsProcessor } from './item.processor';

@Module({
  imports: [
    DatabaseModule,
    FileModule,
    BullModule.registerQueue({ name: 'items' }),
  ],
  controllers: [ItemController],
  providers: [ItemService, ItemsProcessor],
  // The `items` queue, for the readiness probe's Redis round trip.
  exports: [BullModule],
})
export class ItemModule {}
