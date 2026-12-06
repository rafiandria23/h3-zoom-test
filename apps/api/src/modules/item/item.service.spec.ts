// Only QueueEvents talks to Redis on construction; keep the rest of bullmq real.
jest.mock('bullmq', () => ({
  ...jest.requireActual('bullmq'),
  QueueEvents: jest.fn(),
}));

import { Logger } from '@nestjs/common';
import { QueueEvents } from 'bullmq';

import {
  CommonService,
  SSE_EVENT_REPLAY_PAGE_SIZE,
  SortDirection,
} from '../common';
import { EventType } from '../../generated/prisma/enums';
import type { Event, Item } from '../../generated/prisma/client';
import type { DatabaseService } from '../database/database.service';

import {
  ITEM_FAILURE_REASON,
  ITEM_PROCESS_JOB_OPTIONS,
  REDIS_CLOSE_TIMEOUT_MS,
  REDIS_READY_TIMEOUT_MS,
} from './item.constant';
import { ItemSortField, type ListItemsQueryDto } from './item.dto';
import { ItemService } from './item.service';

type FindManyArgs = {
  where?: { seq?: { gt: bigint } };
  orderBy?: unknown;
  take?: number;
};

function makeEvent(seq: number, over: Partial<Event> = {}): Event {
  return {
    id: `evt-${seq}`,
    seq: BigInt(seq),
    type: EventType.item_processed,
    payload: { score: seq },
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    item_id: `item-${seq}`,
    ...over,
  } as Event;
}

describe('ItemService.iterateEventsSince', () => {
  function buildService(findMany: jest.Mock) {
    const db = { event: { findMany } } as unknown as DatabaseService;
    return new ItemService(
      db,
      {} as never, // itemsQueue - unused here
      {} as never, // config - unused here
      {} as never, // commonService - unused here
    );
  }

  it('replays the whole log from the beginning as SSE messages', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        makeEvent(1, { type: EventType.item_submitted, payload: null }),
        makeEvent(2),
      ]);
    const service = buildService(findMany);

    const messages = [];
    for await (const row of service.iterateEventsSince(null)) {
      messages.push(row.message);
    }

    expect(findMany).toHaveBeenCalledTimes(1);
    expect((findMany.mock.calls[0][0] as FindManyArgs).where).toBeUndefined();
    expect(messages).toEqual([
      {
        id: '1',
        type: EventType.item_submitted,
        data: {
          item_id: 'item-1',
          payload: null,
          created_at: new Date('2026-01-01T00:00:00.000Z'),
        },
      },
      {
        id: '2',
        type: EventType.item_processed,
        data: {
          item_id: 'item-2',
          payload: { score: 2 },
          created_at: new Date('2026-01-01T00:00:00.000Z'),
        },
      },
    ]);
  });

  it('queries strictly past the provided cursor', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([]);
    const service = buildService(findMany);

    const messages = [];
    for await (const row of service.iterateEventsSince(42n)) {
      messages.push(row.message);
    }

    expect(messages).toHaveLength(0);
    expect((findMany.mock.calls[0][0] as FindManyArgs).where).toEqual({
      seq: { gt: 42n },
    });
  });

  it('keeps paging while batches are full, advancing the cursor each page', async () => {
    const page1 = Array.from({ length: SSE_EVENT_REPLAY_PAGE_SIZE }, (_, i) =>
      makeEvent(i + 1),
    );
    const page2 = [makeEvent(SSE_EVENT_REPLAY_PAGE_SIZE + 1)];
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(page1)
      .mockResolvedValueOnce(page2);
    const service = buildService(findMany);

    const seqs = [];
    for await (const row of service.iterateEventsSince(null)) {
      seqs.push(row.seq);
    }

    expect(seqs).toHaveLength(SSE_EVENT_REPLAY_PAGE_SIZE + 1);
    expect(seqs.at(-1)).toBe(BigInt(SSE_EVENT_REPLAY_PAGE_SIZE + 1));
    expect(findMany).toHaveBeenCalledTimes(2);
    expect((findMany.mock.calls[1][0] as FindManyArgs).where).toEqual({
      seq: { gt: BigInt(SSE_EVENT_REPLAY_PAGE_SIZE) },
    });
  });
});

describe('ItemService.latestEventSeq', () => {
  const build = (max: bigint | null) => {
    const aggregate = jest.fn().mockResolvedValue({ _max: { seq: max } });
    const db = { event: { aggregate } } as unknown as DatabaseService;
    return {
      service: new ItemService(db, {} as never, {} as never, {} as never),
      aggregate,
    };
  };

  it('returns the newest seq', async () => {
    const { service, aggregate } = build(42n);

    await expect(service.latestEventSeq()).resolves.toBe(42n);
    expect(aggregate).toHaveBeenCalledWith({ _max: { seq: true } });
  });

  it('returns 0n for an empty log, so every future event is past it', async () => {
    const { service } = build(null);

    await expect(service.latestEventSeq()).resolves.toBe(0n);
  });
});

describe('ItemService.listItems', () => {
  function makeItem(id: string, over: Partial<Item> = {}): Item {
    return {
      id,
      content_type: 'text',
      label: `label-${id}`,
      value: `value-${id}`,
      file_ref: null,
      mime_type: null,
      size: null,
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      updated_at: new Date('2026-01-01T00:00:00.000Z'),
      deleted_at: null,
      events: [],
      ...over,
    } as unknown as Item;
  }

  function buildService(findMany: jest.Mock) {
    const db = { item: { findMany } } as unknown as DatabaseService;
    return new ItemService(
      db,
      {} as never, // itemsQueue - unused here
      {} as never, // config - unused here
      new CommonService(),
    );
  }

  const query = (over: Partial<ListItemsQueryDto> = {}): ListItemsQueryDto => ({
    page: 1,
    size: 10,
    sort_by: ItemSortField.CreatedAt,
    sort_direction: SortDirection.Asc,
    ...over,
  });

  it('translates page/size/sort into skip/take/orderBy', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([]);
    const service = buildService(findMany);

    await service.listItems(
      query({
        page: 3,
        size: 5,
        sort_by: ItemSortField.Label,
        sort_direction: SortDirection.Desc,
      }),
    );

    expect(findMany).toHaveBeenCalledWith({
      where: { deleted_at: null },
      orderBy: { label: 'desc' },
      include: { events: true },
      skip: 10,
      take: 5,
    });
  });

  it('reports the returned page count and applied sort in metadata', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([
      makeItem('a', {
        events: [{ type: EventType.item_processed, payload: { score: 42 } }],
      } as unknown as Partial<Item>),
      makeItem('b'),
      makeItem('c', {
        events: [{ type: EventType.item_failed, payload: { reason: 'x' } }],
      } as unknown as Partial<Item>),
      makeItem('d', {
        events: [
          { type: EventType.item_failed, payload: { reason: 'x' } },
          { type: EventType.item_processed, payload: { score: 7 } },
        ],
      } as unknown as Partial<Item>),
    ]);
    const service = buildService(findMany);

    const result = await service.listItems(query({ page: 2, size: 4 }));

    expect(result.metadata).toEqual({
      pagination: { page: 2, size: 4, total: 4 },
      sort: { by: ItemSortField.CreatedAt, direction: SortDirection.Asc },
    });
    expect(result.data).toEqual([
      expect.objectContaining({
        id: 'a',
        status: 'done',
        result: { score: 42 },
      }),
      expect.objectContaining({ id: 'b', status: 'pending', result: null }),
      expect.objectContaining({ id: 'c', status: 'failed', result: null }),
      // A result recorded after a failure wins.
      expect.objectContaining({
        id: 'd',
        status: 'done',
        result: { score: 7 },
      }),
    ]);
  });

  it('returns total 0 for a page past the end', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([]);
    const service = buildService(findMany);

    const result = await service.listItems(query({ page: 99 }));

    expect(result.metadata).toMatchObject({
      pagination: { page: 99, size: 10, total: 0 },
    });
    expect(result.data).toEqual([]);
  });
});

describe('ItemService lifecycle', () => {
  const MockQueueEvents = QueueEvents as unknown as jest.Mock;

  function buildService() {
    const handlers: Record<string, (arg?: unknown) => void> = {};
    const queueEvents = {
      on: jest.fn((name: string, fn: (arg?: unknown) => void) => {
        handlers[name] = fn;
      }),
      waitUntilReady: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
    };
    MockQueueEvents.mockImplementation(() => queueEvents);
    const values: Record<string, unknown> = {
      'redis.host': '127.0.0.1',
      'redis.port': 6379,
      'redis.dbIndex': 2,
      'redis.user': 'app',
      'redis.password': 'secret',
    };
    const config = {
      get: jest.fn((key: string) => values[key]),
      getOrThrow: jest.fn((key: string) => values[key]),
    };
    const service = new ItemService(
      {} as never, // db - unused here
      {} as never, // itemsQueue - unused here
      config as never,
      {} as never, // commonService - unused here
    );
    return { service, queueEvents, handlers };
  }

  afterEach(() => {
    jest.restoreAllMocks();
    MockQueueEvents.mockReset();
  });

  it('connects QueueEvents to the configured Redis, with credentials, and waits until ready', async () => {
    const { service, queueEvents } = buildService();

    await service.onModuleInit();

    expect(MockQueueEvents).toHaveBeenCalledWith('items', {
      connection: {
        host: '127.0.0.1',
        port: 6379,
        db: 2,
        username: 'app',
        password: 'secret',
      },
    });
    expect(queueEvents.waitUntilReady).toHaveBeenCalled();
  });

  it('turns every "completed" job into an eventTicks tick', async () => {
    const { service, handlers } = buildService();
    await service.onModuleInit();
    const tick = jest.fn();
    service.eventTicks.subscribe(tick);

    handlers['completed']();
    handlers['completed']();

    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('also ticks when a job is queued, so item_submitted streams live', async () => {
    const { service, handlers } = buildService();
    await service.onModuleInit();
    const tick = jest.fn();
    service.eventTicks.subscribe(tick);

    handlers['waiting']();

    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('also ticks when a job fails, so item_failed streams live', async () => {
    const { service, handlers } = buildService();
    await service.onModuleInit();
    const tick = jest.fn();
    service.eventTicks.subscribe(tick);

    handlers['failed']();

    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('logs QueueEvents errors instead of crashing', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { service, handlers } = buildService();
    await service.onModuleInit();

    const err = new Error('redis down');
    handlers['error'](err);

    expect(error).toHaveBeenCalledWith('items QueueEvents error', err);
  });

  it('fails startup with the Redis address when QueueEvents never gets ready', async () => {
    jest.useFakeTimers();
    const { service, queueEvents } = buildService();
    queueEvents.waitUntilReady.mockReturnValueOnce(
      new Promise(() => undefined),
    );

    const init = service.onModuleInit();
    const settled = expect(init).rejects.toThrow(
      `Redis at 127.0.0.1:6379 was not ready within ${REDIS_READY_TIMEOUT_MS} ms`,
    );
    await jest.advanceTimersByTimeAsync(REDIS_READY_TIMEOUT_MS);

    await settled;
    jest.useRealTimers();
  });

  it('does not wait on a QueueEvents close that hangs', async () => {
    jest.useFakeTimers();
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { service, queueEvents } = buildService();
    await service.onModuleInit();
    queueEvents.close.mockReturnValueOnce(new Promise(() => undefined));

    const destroy = service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(REDIS_CLOSE_TIMEOUT_MS);

    await expect(destroy).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      `Shutdown: Error: closing QueueEvents took over ${REDIS_CLOSE_TIMEOUT_MS} ms`,
    );
    jest.useRealTimers();
  });

  it('shuts down cleanly when startup never created QueueEvents', async () => {
    const { service } = buildService();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });

  it('completes open streams and closes QueueEvents on destroy', async () => {
    const { service, queueEvents } = buildService();
    await service.onModuleInit();
    const complete = jest.fn();
    service.eventTicks.subscribe({ complete });

    await service.onModuleDestroy();

    expect(complete).toHaveBeenCalled();
    expect(queueEvents.close).toHaveBeenCalled();
  });

  it('destroys cleanly when init never ran', async () => {
    const { service } = buildService();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});

describe('ItemService.submitItem', () => {
  function buildService(created: Partial<Item>) {
    const tx = {
      item: { create: jest.fn().mockResolvedValue(created) },
      event: { create: jest.fn().mockResolvedValue({}) },
    };
    const db = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      item: { update: jest.fn().mockResolvedValue({}) },
    };
    const itemsQueue = { add: jest.fn().mockResolvedValue({}) };
    const service = new ItemService(
      db as unknown as DatabaseService,
      itemsQueue as never,
      {} as never, // config - unused here
      new CommonService(),
    );
    return { service, tx, itemsQueue, db };
  }

  it('persists the item and its item_submitted event, then enqueues it', async () => {
    const { service, tx, itemsQueue } = buildService({
      id: 'item-1',
      size: null,
    });

    const result = await service.submitItem({
      content_type: 'text',
      label: 'hello',
      value: 'world',
    } as never);

    expect(tx.item.create).toHaveBeenCalledWith({
      data: {
        content_type: 'text',
        label: 'hello',
        value: 'world',
        file_ref: undefined,
        mime_type: undefined,
        size: undefined,
      },
    });
    expect(tx.event.create).toHaveBeenCalledWith({
      data: { item_id: 'item-1', type: EventType.item_submitted },
    });
    expect(itemsQueue.add).toHaveBeenCalledWith(
      'process',
      { itemId: 'item-1' },
      { ...ITEM_PROCESS_JOB_OPTIONS, jobId: 'item-1' },
    );
    expect(result).toMatchObject({
      success: true,
      data: { id: 'item-1', size: null },
    });
  });

  it('never returns the persisted bigint size', async () => {
    const { service } = buildService({ id: 'item-2', size: 20480n });

    const result = await service.submitItem({
      content_type: 'file',
      label: 'doc',
      file_ref: 'abc-doc.pdf',
      mime_type: 'application/pdf',
      size: 20480,
    } as never);

    expect(result.data).toMatchObject({ size: 20480 });
    expect(typeof (result.data as { size: unknown }).size).toBe('number');
  });

  it('does not enqueue when the transaction fails', async () => {
    const { service, tx, itemsQueue } = buildService({ id: 'item-3' });
    tx.event.create.mockRejectedValueOnce(new Error('db down'));

    await expect(
      service.submitItem({
        content_type: 'text',
        label: 'x',
        value: 'y',
      } as never),
    ).rejects.toThrow('db down');
    expect(itemsQueue.add).not.toHaveBeenCalled();
  });

  it('retries the processing job with backoff', () => {
    expect(ITEM_PROCESS_JOB_OPTIONS).toMatchObject({
      attempts: expect.any(Number),
      backoff: { type: 'exponential' },
    });
    expect(ITEM_PROCESS_JOB_OPTIONS.attempts).toBeGreaterThan(1);
  });

  it('hides the item and fails when it cannot be enqueued', async () => {
    const { service, itemsQueue, db } = buildService({ id: 'item-4' });
    itemsQueue.add.mockRejectedValueOnce(new Error('redis down'));

    await expect(
      service.submitItem({
        content_type: 'text',
        label: 'x',
        value: 'y',
      } as never),
    ).rejects.toThrow('redis down');
    expect(db.item.update).toHaveBeenCalledWith({
      where: { id: 'item-4' },
      data: { deleted_at: expect.any(Date) },
    });
  });

  it('still reports the enqueue error when hiding the item fails too', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { service, itemsQueue, db } = buildService({ id: 'item-5' });
    itemsQueue.add.mockRejectedValueOnce(new Error('redis down'));
    db.item.update.mockRejectedValueOnce(new Error('db down'));

    await expect(
      service.submitItem({
        content_type: 'text',
        label: 'x',
        value: 'y',
      } as never),
    ).rejects.toThrow('redis down');
    expect(error).toHaveBeenCalledWith(
      'Could not hide unqueued item item-5',
      expect.any(Error),
    );
    error.mockRestore();
  });
});

describe('ItemService.processItem', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('waits, scores the item 0-100, and records an item_processed event', async () => {
    jest.useFakeTimers();
    const item = makeItemRow({ id: 'item-1', value: 'v', size: 10n });
    const db = {
      item: { findUniqueOrThrow: jest.fn().mockResolvedValue(item) },
      event: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as DatabaseService;
    const service = new ItemService(db, {} as never, {} as never, {} as never);

    const done = service.processItem('item-1');
    await jest.advanceTimersByTimeAsync(1999);
    expect(db.event.create).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await done;

    expect(db.item.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'item-1' },
    });
    const { data } = (db.event.create as jest.Mock).mock.calls[0][0];
    expect(data).toEqual({
      item_id: 'item-1',
      type: EventType.item_processed,
      payload: { score: expect.any(Number) },
    });
    expect(Number.isInteger(data.payload.score)).toBe(true);
    expect(data.payload.score).toBeGreaterThanOrEqual(0);
    expect(data.payload.score).toBeLessThanOrEqual(100);
  });

  it('records nothing when a retried job finds the item already processed', async () => {
    const db = {
      item: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue(makeItemRow({ id: 'item-1' })),
      },
      event: {
        findFirst: jest.fn().mockResolvedValue({ id: 'evt-1' }),
        create: jest.fn(),
      },
    } as unknown as DatabaseService;
    const service = new ItemService(db, {} as never, {} as never, {} as never);

    await service.processItem('item-1');

    expect(db.event.findFirst).toHaveBeenCalledWith({
      where: { item_id: 'item-1', type: EventType.item_processed },
    });
    expect(db.event.create).not.toHaveBeenCalled();
  });

  it('fails without recording an event when the item does not exist', async () => {
    const db = {
      item: {
        findUniqueOrThrow: jest.fn().mockRejectedValue(new Error('not found')),
      },
      event: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    } as unknown as DatabaseService;
    const service = new ItemService(db, {} as never, {} as never, {} as never);

    await expect(service.processItem('missing')).rejects.toThrow('not found');
    expect(db.event.create).not.toHaveBeenCalled();
  });
});

describe('ItemService.recordFailure', () => {
  function buildDb(existing: unknown) {
    return {
      event: {
        findFirst: jest.fn().mockResolvedValue(existing),
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as DatabaseService;
  }

  it('records an item_failed event with the generic reason', async () => {
    const db = buildDb(null);
    const service = new ItemService(db, {} as never, {} as never, {} as never);

    await service.recordFailure('item-1');

    expect(db.event.findFirst).toHaveBeenCalledWith({
      where: {
        item_id: 'item-1',
        type: { in: [EventType.item_processed, EventType.item_failed] },
      },
    });
    expect(db.event.create).toHaveBeenCalledWith({
      data: {
        item_id: 'item-1',
        type: EventType.item_failed,
        payload: { reason: ITEM_FAILURE_REASON },
      },
    });
    expect(ITEM_FAILURE_REASON).toBe('processing failed after 3 attempts');
  });

  it('records nothing for an item that already has a result or failure', async () => {
    const db = buildDb({ id: 'evt-1' });
    const service = new ItemService(db, {} as never, {} as never, {} as never);

    await service.recordFailure('item-1');

    expect(db.event.create).not.toHaveBeenCalled();
  });
});

function makeItemRow(over: Partial<Item>): Item {
  return {
    content_type: 'text',
    label: 'label',
    value: null,
    file_ref: null,
    mime_type: null,
    size: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    deleted_at: null,
    ...over,
  } as Item;
}
