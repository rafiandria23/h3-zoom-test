import { randomUUID } from 'node:crypto';

import axios from 'axios';

const ITEMS = '/api/v1/items';
// The worker handles one job at a time, 2 s each, and this suite alone queues
// ~9 items. Jobs left in Redis by an earlier run or a manual submit go first,
// so the wait must cover a backlog, not just one item.
const PROCESSING_TIMEOUT_MS = 60_000;

jest.setTimeout(2 * PROCESSING_TIMEOUT_MS);

interface ItemData {
  id: string;
  content_type: string;
  label: string;
  value: unknown;
  file_ref: string | null;
  mime_type: string | null;
  size: number | null;
  created_at: string;
}

interface ListEntry extends ItemData {
  status: 'pending' | 'done';
  result: { score: number } | null;
}

interface SseFrame {
  id?: string;
  event?: string;
  data?: { item_id: string; payload: unknown; created_at: string };
}

/** Unique per run, so assertions never depend on rows left by earlier runs. */
const uniqueLabel = (prefix: string) => `${prefix}-${randomUUID()}`;

/** Accepts every status so 4xx responses can be asserted, not thrown. */
const post = (body: unknown) =>
  axios.post(ITEMS, body, { validateStatus: () => true });

const list = (params: Record<string, unknown> = {}) =>
  axios.get<{ data: ListEntry[]; metadata: unknown }>(ITEMS, {
    params,
    validateStatus: () => true,
  });

async function submit(body: Record<string, unknown>): Promise<ItemData> {
  const res = await post(body);
  expect(res.status).toBe(201);
  return res.data.data;
}

async function waitForDone(id: string): Promise<ListEntry> {
  const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await list({
      size: 600,
      sort_by: 'created_at',
      sort_direction: 'desc',
    });
    const entry = res.data.data.find((e) => e.id === id);
    if (entry?.status === 'done') {
      return entry;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `item ${id} was not processed within ${PROCESSING_TIMEOUT_MS} ms`,
  );
}

/**
 * Opens the SSE stream and collects frames until `until` is satisfied, then
 * aborts. axios can't stream in Node without adapters, so this uses fetch.
 */
async function collectSse(
  until: (frames: SseFrame[]) => boolean,
  headers: Record<string, string> = {},
  onOpen?: () => Promise<unknown>,
): Promise<{ frames: SseFrame[]; contentType: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROCESSING_TIMEOUT_MS);
  const res = await fetch(`${axios.defaults.baseURL}${ITEMS}/events`, {
    headers,
    signal: controller.signal,
  });
  // The stream is open (headers received); frames buffer until read below.
  await onOpen?.();
  const frames: SseFrame[] = [];
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        frames.push(parseFrame(buffer.slice(0, end)));
        buffer = buffer.slice(end + 2);
      }
      if (until(frames)) {
        break;
      }
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      throw err;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  if (!until(frames)) {
    throw new Error(`SSE condition not met; got ${frames.length} frames`);
  }
  return { frames, contentType: res.headers.get('content-type') };
}

function parseFrame(raw: string): SseFrame {
  const frame: SseFrame = {};
  for (const line of raw.split('\n')) {
    const sep = line.indexOf(':');
    const field = line.slice(0, sep);
    const value = line.slice(sep + 1).trimStart();
    if (field === 'id') frame.id = value;
    else if (field === 'event') frame.event = value;
    else if (field === 'data') frame.data = JSON.parse(value);
  }
  return frame;
}

const framesFor = (frames: SseFrame[], itemId: string) =>
  frames.filter((f) => f.data?.item_id === itemId);

describe('POST /api/v1/items', () => {
  it.each([
    ['text', 'hello'],
    ['long_text', 'a much longer body of text'],
    ['numeric', 42.5],
  ])(
    'creates a %s item in the success envelope',
    async (content_type, value) => {
      const label = uniqueLabel(content_type);

      const res = await post({ content_type, label, value });

      expect(res.status).toBe(201);
      expect(res.data).toMatchObject({
        success: true,
        timestamp: expect.any(String),
        data: {
          id: expect.any(String),
          content_type,
          label,
          value,
          file_ref: null,
          mime_type: null,
          size: null,
        },
      });
    },
  );

  it('streams a multipart upload to storage and reports server-derived metadata', async () => {
    const form = new FormData();
    form.append('content_type', 'file');
    form.append('label', uniqueLabel('file'));
    form.append(
      'file',
      new Blob(['hello e2e'], { type: 'text/plain' }),
      'notes.txt',
    );

    const res = await axios.post(ITEMS, form);

    expect(res.status).toBe(201);
    expect(res.data.data).toMatchObject({
      content_type: 'file',
      file_ref: expect.stringMatching(/-notes\.txt$/),
      mime_type: 'text/plain',
      size: 9,
    });
  });

  it('reports the per-client submit rate limit on every submission', async () => {
    const res = await post({ content_type: 'text', label: '', value: 'x' });

    expect(res.status).toBe(400);
    expect(res.headers['x-ratelimit-limit']).toBe('60');
    expect(Number(res.headers['x-ratelimit-remaining'])).toBeLessThan(60);
  });

  it('rejects an upload attached to a non-file item', async () => {
    const form = new FormData();
    form.append('content_type', 'text');
    form.append('label', uniqueLabel('stray'));
    form.append('value', 'x');
    form.append('file', new Blob(['x'], { type: 'text/plain' }), 'stray.txt');

    const res = await axios.post(ITEMS, form, { validateStatus: () => true });

    expect(res.status).toBe(400);
  });

  it('ignores client-supplied file metadata on a JSON submission', async () => {
    const data = await submit({
      content_type: 'text',
      label: uniqueLabel('spoof'),
      value: 'x',
      file_ref: '../../etc/passwd',
      mime_type: 'application/x-evil',
      size: 1,
    });

    expect(data).toMatchObject({ file_ref: null, mime_type: null, size: null });
  });

  it.each<[string, Record<string, unknown>]>([
    [
      'an unknown content_type',
      { content_type: 'video', label: 'x', value: 'x' },
    ],
    ['a missing label', { content_type: 'text', value: 'x' }],
    ['an empty label', { content_type: 'text', label: '', value: 'x' }],
    [
      'a numeric value for text',
      { content_type: 'text', label: 'x', value: 1 },
    ],
    [
      'a blank value for long_text',
      { content_type: 'long_text', label: 'x', value: '   ' },
    ],
    [
      'a string value for numeric',
      { content_type: 'numeric', label: 'x', value: '42' },
    ],
    ['a missing value for text', { content_type: 'text', label: 'x' }],
    [
      'a null value for numeric',
      { content_type: 'numeric', label: 'x', value: null },
    ],
    ['a file item with no upload', { content_type: 'file', label: 'x' }],
  ])('rejects %s with 400', async (_, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
  });
});

describe('GET /api/v1/items', () => {
  it('lists a submitted item as pending, then done with a 0-100 score', async () => {
    const { id } = await submit({
      content_type: 'text',
      label: uniqueLabel('lifecycle'),
      value: 'v',
    });

    const first = await list({
      size: 600,
      sort_by: 'created_at',
      sort_direction: 'desc',
    });
    expect(first.data.data.find((e) => e.id === id)).toBeDefined();

    const done = await waitForDone(id);
    expect(done.result?.score).toBeGreaterThanOrEqual(0);
    expect(done.result?.score).toBeLessThanOrEqual(100);
  });

  it('applies defaults and echoes pagination and sort in metadata', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.data.metadata).toEqual({
      pagination: { page: 1, size: 10, total: res.data.data.length },
      sort: { by: expect.any(String), direction: expect.any(String) },
    });
    expect(res.data.data.length).toBeLessThanOrEqual(10);
  });

  it('pages without overlap', async () => {
    await submit({
      content_type: 'text',
      label: uniqueLabel('page'),
      value: 'a',
    });
    await submit({
      content_type: 'text',
      label: uniqueLabel('page'),
      value: 'b',
    });
    const params = { size: 1, sort_by: 'created_at', sort_direction: 'desc' };

    const [p1, p2] = await Promise.all([
      list({ ...params, page: 1 }),
      list({ ...params, page: 2 }),
    ]);

    expect(p1.data.data).toHaveLength(1);
    expect(p2.data.data).toHaveLength(1);
    expect(p1.data.data[0].id).not.toBe(p2.data.data[0].id);
  });

  it.each(['asc', 'desc'])('sorts by created_at %s', async (direction) => {
    const res = await list({
      size: 50,
      sort_by: 'created_at',
      sort_direction: direction,
    });
    const times = res.data.data.map((e) => Date.parse(e.created_at));

    const sorted = [...times].sort((a, b) =>
      direction === 'asc' ? a - b : b - a,
    );
    expect(times).toEqual(sorted);
  });

  it.each<[string, Record<string, unknown>]>([
    ['page 0', { page: 0 }],
    ['size 0', { size: 0 }],
    ['size above the max', { size: 601 }],
    ['a non-numeric size', { size: 'ten' }],
    ['an unsortable column', { sort_by: 'value' }],
    ['an unknown direction', { sort_direction: 'sideways' }],
  ])('rejects %s with 400', async (_, params) => {
    const res = await list(params);

    expect(res.status).toBe(400);
  });
});

describe('GET /api/v1/items/events (SSE)', () => {
  it('starts a fresh connection at the live tail and resumes by Last-Event-ID', async () => {
    // Fully processed before the stream opens: it is history.
    const old = await submit({
      content_type: 'text',
      label: uniqueLabel('sse-old'),
      value: 'v',
    });
    await waitForDone(old.id);

    let id = '';
    const hasProcessed = (frames: SseFrame[]) =>
      framesFor(frames, id).some((f) => f.event === 'item_processed');

    const { frames, contentType } = await collectSse(
      hasProcessed,
      {},
      async () => {
        ({ id } = await submit({
          content_type: 'text',
          label: uniqueLabel('sse-new'),
          value: 'v',
        }));
      },
    );

    expect(contentType).toMatch(/^text\/event-stream/);
    expect(framesFor(frames, old.id)).toEqual([]);
    const processed = framesFor(frames, id).find(
      (f) => f.event === 'item_processed',
    ) as SseFrame;
    expect(processed.data?.payload).toEqual({ score: expect.any(Number) });

    // Resume from just before that event: it must be redelivered, and nothing
    // at or before the cursor may come back.
    const cursor = BigInt(processed.id as string) - 1n;
    const resumed = await collectSse(hasProcessed, {
      'Last-Event-ID': cursor.toString(),
    });
    expect(
      resumed.frames.every((f) => f.id === undefined || BigInt(f.id) > cursor),
    ).toBe(true);
    expect(framesFor(resumed.frames, id)).toEqual([processed]);
  });

  it('streams item_submitted as soon as the item is queued, before processing ends', async () => {
    let id = '';

    // Processing takes at least 2 s, so a stream that only woke on completed
    // jobs could not deliver item_submitted on its own.
    const { frames } = await collectSse(
      (got) => framesFor(got, id).some((f) => f.event === 'item_submitted'),
      {},
      async () => {
        ({ id } = await submit({
          content_type: 'text',
          label: uniqueLabel('sse-submitted'),
          value: 'v',
        }));
      },
    );

    expect(framesFor(frames, id).map((f) => f.event)).toEqual([
      'item_submitted',
    ]);
  });
});
