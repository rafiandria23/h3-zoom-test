# Spec: start a fresh SSE connection at the live tail

Status: implemented

## Problem

`GET /api/v1/items/events` uses `Event.seq` as its `Last-Event-ID` cursor. A
connection that arrives **without** `Last-Event-ID` gets cursor `null`, and
`ItemService.iterateEventsSince(null)` replays the **entire** event log before
going live.

Every page load is such a connection (the browser only sends `Last-Event-ID`
when an `EventSource` reconnects on its own). So the cost of opening the app
grows with every item ever submitted: two events per item, streamed to every
new tab, in pages of 600. The web client gains nothing from it. It builds the
list from `GET /api/v1/items`, and the replayed `item_submitted` burst only
triggers one debounced refetch.

## Decision

A connection without `Last-Event-ID` starts at the **live tail**: its cursor
is the highest `seq` at the moment it connects, so it receives only events
persisted after that. A connection with `Last-Event-ID` resumes exactly as
today.

To close the gap between the list fetch and the stream opening, the web client
refetches the list (`items` tag, debounced) whenever its stream becomes `live`.

## Contract

| Request                 | Today                     | After                              |
| ----------------------- | ------------------------- | ---------------------------------- |
| No `Last-Event-ID`      | Replays the whole log     | Events after the latest `seq` only |
| `Last-Event-ID: <seq>`  | Events with `seq > <seq>` | Unchanged                          |
| Invalid `Last-Event-ID` | Treated as missing        | Treated as missing (so: live tail) |

Event names, frame shape (`id`, `event`, `data`), the `ping` heartbeat and the
OpenAPI document do not change. `item-events.contract.spec.ts` still applies
as is.

### Why the web client stays correct

- **Fresh connection (page load).** The list is fetched over REST; the stream
  opens at the tail. An item processed between the two would stay `pending`
  on screen. The refetch on `live` picks it up: anything persisted before the
  stream's cursor is in the refetched list, anything after it arrives as an
  event. Both orders of "refetch response" and "event" end in the same state,
  because the DB row is written before its event is emitted.
- **Automatic reconnect.** The browser sends `Last-Event-ID`, so nothing is
  missed. The refetch on `live` is redundant there but cheap.
- **New tab joining a `SharedWorker` stream that is already live.** The tab
  fetches its own list after the stream opened, so it has no gap. It may
  refetch once more on the `live` status it receives on joining.

## Alternatives considered

- **Cap the replay** (last N events or last T minutes). Still streams history
  the client discards, and N or T is arbitrary.
- **Return a `since` cursor with `GET /items`** and pass it as
  `?since=` on connect. Exact, but it changes the REST contract, the generated
  client, and couples the list query to the stream. More moving parts for the
  same result as the refetch-on-live.

## Changes

Split in two tasks to stay within five files each.

**Task A: API**

1. `ItemService.latestEventSeq()`: `max(seq)` over `events` (`0n` when empty).
2. `ItemController.sseEvents`: when there is no valid `Last-Event-ID`, resolve
   the cursor from `latestEventSeq()` before the first drain. Ticks are still
   subscribed before that first drain, so none is lost.
3. Unit specs for both.
4. `apps/api-e2e` SSE test: open the stream first, then submit, and assert a
   fresh connection receives no history while a `Last-Event-ID` resume still
   does.

**Task B: web and docs**

1. `use-item-events.ts`: on a transition to `live`, schedule the existing
   debounced `items` invalidation.
2. Its spec.
3. `CLAUDE.md` (architecture section) and the `README.md` endpoint row: describe
   the new fresh-connection behavior.

## Risks

- A future consumer that wants full history must send `Last-Event-ID: 0`.
  The README row says so.
- Each fresh connection adds one `max(seq)` query (index-backed: `seq` is
  unique). It replaces a scan of the whole log, so load goes down.

## Test plan

- API unit: missing, empty and invalid `Last-Event-ID` resolve to
  `latestEventSeq()`; a numeric one is used as is; a tick during cursor
  resolution is not lost.
- API e2e: fresh connection sees an item submitted after it opened and none
  submitted before; resume from an `item_submitted` id still delivers
  `item_processed`.
- Web unit: becoming `live` invalidates `items` once (debounced); staying
  `live` does not.
- Web e2e: the existing live-update test (second tab) must still pass.

## Rollout

One deploy. No schema change and no data migration. Old and new API instances
can run side by side during a rolling deploy: both speak the same frames.
