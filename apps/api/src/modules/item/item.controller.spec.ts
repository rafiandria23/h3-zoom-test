import type { MessageEvent } from '@nestjs/common';
import { Subject } from 'rxjs';

import { SSE_HEARTBEAT_INTERVAL_MS } from '../common';

import { ItemController } from './item.controller';
import type { ItemService } from './item.service';

type Row = { seq: bigint; message: MessageEvent };

const row = (seq: number): Row => ({
  seq: BigInt(seq),
  message: { id: String(seq), type: 'item_processed', data: { seq } },
});

/**
 * Fake service whose event log is a mutable array: `iterateEventsSince`
 * yields the rows past the cursor, like the real `seq > cursor` query.
 */
function buildController(log: Row[] = []) {
  const processed = new Subject<void>();
  const iterateEventsSince = jest.fn(async function* (cursor: bigint | null) {
    yield* log.filter((r) => cursor === null || r.seq > cursor);
  });
  const service = {
    submitItem: jest.fn().mockResolvedValue('submitted'),
    listItems: jest.fn().mockResolvedValue('listed'),
    iterateEventsSince,
    processedEvents: processed.asObservable(),
  } as unknown as ItemService;

  return {
    controller: new ItemController(service),
    service,
    processed,
    iterateEventsSince,
  };
}

/** Lets the async-generator-backed `from()` drain fully. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('ItemController', () => {
  it('submit merges the body with the server-derived file descriptor', async () => {
    const { controller, service } = buildController();

    await expect(
      controller.submit({ content_type: 'file', label: 'doc' } as never, {
        file_ref: 'abc-doc.pdf',
        mime_type: 'application/pdf',
        size: 3,
      }),
    ).resolves.toBe('submitted');

    expect(service.submitItem).toHaveBeenCalledWith({
      content_type: 'file',
      label: 'doc',
      file_ref: 'abc-doc.pdf',
      mime_type: 'application/pdf',
      size: 3,
    });
  });

  it('rejects a file item without an upload', () => {
    const { controller, service } = buildController();

    expect(() =>
      controller.submit({ content_type: 'file', label: 'doc' } as never, {}),
    ).toThrow('file is required for content_type "file"');
    expect(service.submitItem).not.toHaveBeenCalled();
  });

  it('rejects an upload on a non-file item', () => {
    const { controller, service } = buildController();

    expect(() =>
      controller.submit(
        { content_type: 'text', label: 'note', value: 'x' } as never,
        { file_ref: 'abc-x.txt', mime_type: 'text/plain', size: 1 },
      ),
    ).toThrow('file is not allowed for content_type "text"');
    expect(service.submitItem).not.toHaveBeenCalled();
  });

  it('list delegates the query to the service', async () => {
    const { controller, service } = buildController();
    const query = { page: 1, size: 20 } as never;

    await expect(controller.list(query)).resolves.toBe('listed');
    expect(service.listItems).toHaveBeenCalledWith(query);
  });
});

describe('ItemController.sseEvents', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['missing', undefined, null],
    ['empty', '', null],
    ['non-numeric', 'not-a-seq', null],
    ['numeric', '7', 7n],
  ])(
    'parses a %s Last-Event-ID into the replay cursor',
    async (_, header, cursor) => {
      const { controller, iterateEventsSince } = buildController();

      const sub = controller.sseEvents(header).subscribe();
      await flush();
      sub.unsubscribe();

      expect(iterateEventsSince).toHaveBeenCalledWith(cursor);
    },
  );

  it('replays the backlog past the cursor, then re-drains from the advanced cursor on each tick', async () => {
    const log = [row(1), row(2), row(3)];
    const { controller, processed, iterateEventsSince } = buildController(log);
    const seen: MessageEvent[] = [];

    const sub = controller.sseEvents('1').subscribe((m) => seen.push(m));
    await flush();
    expect(seen.map((m) => m.id)).toEqual(['2', '3']);

    log.push(row(4));
    processed.next();
    await flush();

    expect(seen.map((m) => m.id)).toEqual(['2', '3', '4']);
    expect(iterateEventsSince).toHaveBeenLastCalledWith(3n);
    sub.unsubscribe();
  });

  it('emits a ping heartbeat on an interval and stops everything on unsubscribe', async () => {
    jest.useFakeTimers();
    const { controller, processed, iterateEventsSince } = buildController();
    const seen: MessageEvent[] = [];

    const sub = controller.sseEvents().subscribe((m) => seen.push(m));
    await jest.advanceTimersByTimeAsync(SSE_HEARTBEAT_INTERVAL_MS * 2);

    expect(seen).toEqual([
      { type: 'ping', data: {} },
      { type: 'ping', data: {} },
    ]);

    sub.unsubscribe();
    processed.next();
    await jest.advanceTimersByTimeAsync(SSE_HEARTBEAT_INTERVAL_MS);

    expect(seen).toHaveLength(2);
    expect(iterateEventsSince).toHaveBeenCalledTimes(1);
  });
});
