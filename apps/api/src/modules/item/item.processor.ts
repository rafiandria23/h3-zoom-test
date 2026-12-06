import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

import { ItemService } from './item.service';

@Processor('items')
export class ItemsProcessor extends WorkerHost {
  private readonly logger = new Logger(ItemsProcessor.name);

  constructor(private readonly itemService: ItemService) {
    super();
  }

  override async process(job: Job<{ itemId: string }>) {
    return this.itemService.processItem(job.data.itemId);
  }

  /**
   * A retry is a warning; the last failed attempt leaves the item `pending`
   * for good, so it is logged as an error.
   */
  @OnWorkerEvent('failed')
  onFailed(job: Job<{ itemId: string }> | undefined, err: Error) {
    const attempts = job?.opts.attempts ?? 1;
    const made = job?.attemptsMade ?? attempts;
    const message = `Processing item ${job?.data.itemId ?? '(unknown)'} failed (attempt ${made}/${attempts}): ${err.message}`;

    if (made < attempts) {
      this.logger.warn(message);
    } else {
      this.logger.error(message, err.stack);
    }
  }
}
