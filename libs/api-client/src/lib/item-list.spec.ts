import { configureStore } from '@reduxjs/toolkit';

import { baseApi } from './base-api';
import { getNextPageParam, itemListApi, PAGE_SIZE } from './item-list';
import type { ItemControllerListApiResponse } from './generated';

function page(rows: number): ItemControllerListApiResponse {
  return {
    success: true,
    timestamp: '2026-01-01T00:00:00.000Z',
    data: Array.from({ length: rows }, (_, i) => ({
      id: `item-${i}`,
    })) as ItemControllerListApiResponse['data'],
    metadata: {
      pagination: { page: 1, size: PAGE_SIZE, total: rows },
      sort: { by: 'created_at', direction: 'desc' },
    },
  };
}

describe('getNextPageParam', () => {
  it('advances to the next page when the page came back full', () => {
    expect(getNextPageParam(page(PAGE_SIZE), [], 1)).toBe(2);
    expect(getNextPageParam(page(PAGE_SIZE), [], 7)).toBe(8);
  });

  it('stops when the page came back short', () => {
    expect(getNextPageParam(page(PAGE_SIZE - 1), [], 3)).toBeUndefined();
  });

  it('stops on an empty page', () => {
    expect(getNextPageParam(page(0), [], 1)).toBeUndefined();
  });

  it('stops when the response carries no data array', () => {
    expect(
      getNextPageParam(
        { success: true, timestamp: '2026-01-01T00:00:00.000Z' },
        [],
        1,
      ),
    ).toBeUndefined();
  });
});

describe('itemListApi.items (infinite query)', () => {
  const originalFetch = global.fetch;
  let requests: Request[];

  beforeEach(() => {
    requests = [];
    global.fetch = jest.fn(async (input: Parameters<typeof fetch>[0]) => {
      requests.push(input as Request);
      return new Response(JSON.stringify(page(PAGE_SIZE)), {
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const makeStore = () =>
    configureStore({
      reducer: { [baseApi.reducerPath]: baseApi.reducer },
      middleware: (getDefault) => getDefault().concat(baseApi.middleware),
    });

  it('asks for the newest items first, a page at a time, with credentials', async () => {
    const store = makeStore();

    await store.dispatch(itemListApi.endpoints.items.initiate());

    expect(requests).toHaveLength(1);
    const url = new URL(requests[0].url);
    expect(url.pathname).toBe('/api/v1/items');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '1',
      size: String(PAGE_SIZE),
      sort_by: 'created_at',
      sort_direction: 'desc',
    });
    expect(requests[0].credentials).toBe('include');
  });

  it('requests the following page when the first came back full', async () => {
    const store = makeStore();
    await store.dispatch(itemListApi.endpoints.items.initiate());

    await store.dispatch(
      itemListApi.endpoints.items.initiate(undefined, { direction: 'forward' }),
    );

    expect(new URL(requests[1].url).searchParams.get('page')).toBe('2');
  });
});
