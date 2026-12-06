// Pieces of the item events stream shared by the main-thread transport and the
// SharedWorker. They live in their own module, so the worker never imports the
// module that spawns it: Turbopack (Next >= 16.2) hangs `next build` on that
// cycle (vercel/next.js#99593).

import type { ItemEventName } from '@rafiandria23/h3-zoom-test-api-client';

export type SseStatus = 'connecting' | 'live' | 'reconnecting' | 'stale';

// Event names the stream delivers as discrete events (each needs its own
// listener). Typed against the shared contract, kept as literals so this
// module carries no runtime dependency on the api-client barrel — it is also
// bundled into the worker.
export const ITEM_EVENT_NAMES: readonly ItemEventName[] = [
  'item_submitted',
  'item_processed',
  'item_failed',
];

// Consecutive failed connection attempts before the stream is treated as down
// and polling takes over. The stream keeps retrying underneath.
export const RECONNECT_ATTEMPTS_BEFORE_STALE = 4;

export function nextConnectionStatus(
  failures: number,
  closed: boolean,
): SseStatus {
  return closed || failures >= RECONNECT_ATTEMPTS_BEFORE_STALE
    ? 'stale'
    : 'reconnecting';
}
