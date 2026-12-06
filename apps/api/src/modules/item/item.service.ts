import { randomInt } from 'node:crypto';

import {
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { Observable, Subject } from 'rxjs';

import {
  CommonService,
  SSE_EVENT_REPLAY_PAGE_SIZE,
  withTimeout,
} from '../common';
import { EventType } from '../../generated/prisma/enums';
import type { Event, Item, Prisma } from '../../generated/prisma/client';
import { redisConnectionOptions } from '../../configs';
import { DatabaseService } from '../database/database.service';

import {
  ITEM_FAILURE_REASON,
  ITEM_PROCESS_JOB_OPTIONS,
  REDIS_CLOSE_TIMEOUT_MS,
  REDIS_READY_TIMEOUT_MS,
} from './item.constant';
import {
  type CreateItemInput,
  ItemStatus,
  type ListItemsQueryDto,
} from './item.dto';

@Injectable()
export class ItemService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ItemService.name);

  // Redis-backed notification that *some* `items` job was queued or finished,
  // on every API instance regardless of which one took the request or ran the
  // worker.
  private itemsQueueEvents!: QueueEvents;

  // Fan-out "new events may exist" tick to every open SSE stream.
  private readonly eventTick = new Subject<void>();

  constructor(
    private readonly db: DatabaseService,
    @InjectQueue('items') private readonly itemsQueue: Queue,
    private readonly config: ConfigService,
    private readonly commonService: CommonService,
  ) {}

  public async onModuleInit() {
    this.itemsQueueEvents = new QueueEvents('items', {
      connection: redisConnectionOptions(this.config),
    });

    // A queued job follows a committed `item_submitted` row, a completed one
    // its `item_processed` row, and a failed last attempt its `item_failed`
    // row. Either way, streams should drain.
    this.itemsQueueEvents.on('waiting', () => this.eventTick.next());
    this.itemsQueueEvents.on('completed', () => this.eventTick.next());
    this.itemsQueueEvents.on('failed', () => this.eventTick.next());
    this.itemsQueueEvents.on('error', (err) =>
      this.logger.error('items QueueEvents error', err),
    );

    const host = this.config.getOrThrow<string>('redis.host');
    const port = this.config.getOrThrow<number>('redis.port');
    await withTimeout(
      this.itemsQueueEvents.waitUntilReady(),
      REDIS_READY_TIMEOUT_MS,
      `Redis at ${host}:${port} was not ready within ${REDIS_READY_TIMEOUT_MS} ms: check REDIS_HOST, REDIS_PORT, REDIS_TLS and the credentials`,
    );
  }

  public async onModuleDestroy() {
    this.eventTick.complete();
    if (!this.itemsQueueEvents) {
      return;
    }

    await withTimeout(
      this.itemsQueueEvents.close(),
      REDIS_CLOSE_TIMEOUT_MS,
      `closing QueueEvents took over ${REDIS_CLOSE_TIMEOUT_MS} ms`,
    ).catch((err: unknown) => this.logger.warn(`Shutdown: ${err}`));
  }

  /** Emits whenever any `items` job is queued or completes, on any instance. */
  public get eventTicks(): Observable<void> {
    return this.eventTick.asObservable();
  }

  public async submitItem(input: CreateItemInput) {
    const item = await this.db.$transaction(async (tx) => {
      const created = await tx.item.create({
        data: {
          content_type: input.content_type,
          label: input.label,
          value: input.value,
          file_ref: input.file_ref,
          mime_type: input.mime_type,
          size: input.size,
        },
      });

      await tx.event.create({
        data: {
          item_id: created.id,
          type: EventType.item_submitted,
        },
      });

      return created;
    });

    try {
      // The item id as job id: Redis refuses a second job for the same item.
      await this.itemsQueue.add(
        'process',
        { itemId: item.id },
        { ...ITEM_PROCESS_JOB_OPTIONS, jobId: item.id },
      );
    } catch (err) {
      // With no job the item would show `pending` forever: hide it (soft
      // delete), then fail the request so the client can resubmit.
      await this.db.item
        .update({ where: { id: item.id }, data: { deleted_at: new Date() } })
        .catch((cleanupErr: unknown) =>
          this.logger.error(
            `Could not hide unqueued item ${item.id}`,
            cleanupErr,
          ),
        );
      throw err;
    }

    // `size` is a `bigint` off the wire; the JSON serializer can't handle it.
    return this.commonService.successTimestamp({
      data: { ...item, size: toNumberOrNull(item.size) },
    });
  }

  public async listItems(query: ListItemsQueryDto) {
    const { page, size, sort_by, sort_direction } = query;

    const orderBy = {
      [sort_by]: sort_direction,
    } as Prisma.ItemOrderByWithRelationInput;

    const items = await this.db.item.findMany({
      where: { deleted_at: null },
      orderBy,
      include: { events: true },
      skip: (page - 1) * size,
      take: size,
    });

    const data = items.map((item) => {
      const processed = item.events.find(
        (e) => e.type === EventType.item_processed,
      );
      // A recorded result wins over a recorded failure.
      const failed =
        !processed && item.events.some((e) => e.type === EventType.item_failed);

      return {
        id: item.id,
        content_type: item.content_type,
        label: item.label,
        value: item.value,
        file_ref: item.file_ref,
        mime_type: item.mime_type,
        size: toNumberOrNull(item.size),
        created_at: item.created_at,
        status: processed
          ? ItemStatus.Done
          : failed
            ? ItemStatus.Failed
            : ItemStatus.Pending,
        result: processed?.payload ?? null,
      };
    });

    return this.commonService.successTimestamp({
      metadata: {
        pagination: { page, size, total: data.length },
        sort: { by: sort_by, direction: sort_direction },
      },
      data,
    });
  }

  /** The newest event's `seq`, or `0n` when the log is empty. */
  public async latestEventSeq(): Promise<bigint> {
    const { _max } = await this.db.event.aggregate({ _max: { seq: true } });

    return _max.seq ?? 0n;
  }

  /**
   * Replays the persisted event log past `cursor` (a `Last-Event-ID` = `seq`),
   * oldest first, paging until drained. `null` replays from the beginning.
   */
  public async *iterateEventsSince(
    cursor: bigint | null,
  ): AsyncGenerator<{ seq: bigint; message: MessageEvent }> {
    let current = cursor;

    for (;;) {
      const batch = await this.db.event.findMany({
        where: current === null ? undefined : { seq: { gt: current } },
        orderBy: { seq: 'asc' },
        take: SSE_EVENT_REPLAY_PAGE_SIZE,
      });

      for (const event of batch) {
        current = event.seq;
        yield { seq: event.seq, message: this.toMessage(event) };
      }

      if (batch.length < SSE_EVENT_REPLAY_PAGE_SIZE) {
        return;
      }
    }
  }

  /**
   * Records that processing gave up on an item, which then lists as `failed`.
   * Idempotent: an item that already has a result or a failure is left alone.
   */
  public async recordFailure(itemId: string) {
    const settled = await this.db.event.findFirst({
      where: {
        item_id: itemId,
        type: { in: [EventType.item_processed, EventType.item_failed] },
      },
    });
    if (settled) {
      return;
    }

    await this.db.event.create({
      data: {
        item_id: itemId,
        type: EventType.item_failed,
        payload: { reason: ITEM_FAILURE_REASON },
      },
    });
  }

  private toMessage(event: Event): MessageEvent {
    return {
      id: event.seq.toString(),
      type: event.type,
      data: {
        item_id: event.item_id,
        payload: event.payload ?? null,
        created_at: event.created_at,
      },
    };
  }

  private async scoreItem(item: Item): Promise<{ score: number }> {
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // Fold a few item fields into a stable seed so the score is influenced by
    // the item itself, with crypto-grade random jitter layered on top.
    const seed = `${item.id}:${JSON.stringify(item.value) ?? 'null'}:${item.size ?? 0}`;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = Math.trunc(hash * 31 + (seed.codePointAt(i) ?? 0)) % 2_147_483_647;
    }

    const itemFactor = Math.abs(hash % 1000) / 1000; // 0..1 derived from the item
    const noise = randomInt(0, 1000) / 1000; // 0..1 jitter
    const score = Math.round((itemFactor * 0.6 + noise * 0.4) * 100);

    return { score };
  }

  public async processItem(itemId: string) {
    const item = await this.db.item.findUniqueOrThrow({
      where: { id: itemId },
    });

    // Jobs are retried, and a retry can follow a run that already recorded
    // its result: never record a second one.
    const alreadyProcessed = await this.db.event.findFirst({
      where: { item_id: item.id, type: EventType.item_processed },
    });
    if (alreadyProcessed) {
      return;
    }

    const { score } = await this.scoreItem(item);

    await this.db.event.create({
      data: {
        item_id: item.id,
        type: EventType.item_processed,
        payload: { score },
      },
    });
  }
}

/**
 * Narrows a persisted `size` (`bigint | null`) to the API's `number | null`.
 * File byte counts stay well under `Number.MAX_SAFE_INTEGER` (~9 PB), so the
 * conversion is lossless in practice; the `bigint` exists only so Postgres can
 * store values past `integer`'s 2^31 range.
 */
function toNumberOrNull(size: bigint | null): number | null {
  return size === null ? null : Number(size);
}
