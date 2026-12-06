import {
  ITEM_EVENT_NAMES,
  nextConnectionStatus,
  RECONNECT_ATTEMPTS_BEFORE_STALE,
} from './item-events-protocol';

describe('nextConnectionStatus', () => {
  it('keeps reconnecting below the failure threshold', () => {
    expect(nextConnectionStatus(0, false)).toBe('reconnecting');
    expect(
      nextConnectionStatus(RECONNECT_ATTEMPTS_BEFORE_STALE - 1, false),
    ).toBe('reconnecting');
  });

  it('goes stale once the failure threshold is reached', () => {
    expect(nextConnectionStatus(RECONNECT_ATTEMPTS_BEFORE_STALE, false)).toBe(
      'stale',
    );
  });

  it('goes stale immediately when the stream is closed', () => {
    expect(nextConnectionStatus(0, true)).toBe('stale');
  });
});

describe('ITEM_EVENT_NAMES', () => {
  it('lists every event the stream delivers', () => {
    expect(ITEM_EVENT_NAMES).toEqual([
      'item_submitted',
      'item_processed',
      'item_failed',
    ]);
  });
});
