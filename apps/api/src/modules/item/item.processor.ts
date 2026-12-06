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
    try {
      return await this.itemService.processItem(job.data.itemId);
    } catch (err) {
      // On the last attempt, record the failure before BullMQ marks the job
      // failed, so the SSE drain its "failed" tick triggers finds the row.
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.itemService
          .recordFailure(job.data.itemId)
          .catch((recordErr: unknown) =>
            this.logger.error(
              `Could not record the failure of item ${job.data.itemId}`,
              recordErr,
            ),
          );
      }
      throw err;
    }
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
