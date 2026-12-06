import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import { CommonService, type SuccessTimestampDto } from '../modules/common';
import { DatabaseService } from '../modules/database/database.service';

import { READINESS_TIMEOUT_MS } from './app.constant';

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    private readonly commonService: CommonService,
    private readonly db: DatabaseService,
    @InjectQueue('items') private readonly itemsQueue: Queue,
  ) {}

  public getHealth(): SuccessTimestampDto {
    return this.commonService.successTimestamp();
  }

  /** Succeeds only when Postgres and Redis both answer in time. */
  public async getReadiness(): Promise<SuccessTimestampDto> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timed out after ${READINESS_TIMEOUT_MS} ms`)),
        READINESS_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([
        Promise.all([
          this.db.$queryRaw`SELECT 1`,
          this.itemsQueue.getJobCounts('waiting'),
        ]),
        timeout,
      ]);
    } catch (err) {
      this.logger.warn(`Not ready: ${err}`);
      throw new ServiceUnavailableException('Postgres or Redis is unavailable');
    } finally {
      clearTimeout(timer);
    }

    return this.commonService.successTimestamp();
  }
}
