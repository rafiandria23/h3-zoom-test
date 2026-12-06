import type { JobsOptions } from 'bullmq';

// A transient failure (a DB blip, a worker restart) would otherwise leave the
// item `pending` forever: retry with backoff (1 s, 2 s) before giving up.
const ITEM_PROCESS_ATTEMPTS = 3;

export const ITEM_PROCESS_JOB_OPTIONS: JobsOptions = {
  attempts: ITEM_PROCESS_ATTEMPTS,
  backoff: { type: 'exponential', delay: 1_000 },
  // The event log in Postgres is the record; a finished job only costs Redis
  // memory, so drop it after an hour (or past the newest 1000).
  removeOnComplete: { age: 3_600, count: 1_000 },
  // Keep exhausted failures for a week, for inspection.
  removeOnFail: { age: 7 * 24 * 3_600 },
};

// Submissions per client IP, counted across every API instance (in Redis).
// Generous for a person; a wall for a script filling the uploads disk.
export const ITEM_SUBMIT_THROTTLER = {
  name: 'default',
  ttl: 60_000,
  limit: 60,
};

// `item_failed` payload. Generic on purpose: the underlying error (stacks,
// SQL, paths) stays in the logs and never reaches clients.
export const ITEM_FAILURE_REASON = `processing failed after ${ITEM_PROCESS_ATTEMPTS} attempts`;

// QueueEvents must connect within this at startup, or the API exits with an
// error naming the Redis settings, instead of hanging silently (Redis down,
// wrong port, or REDIS_TLS not matching the server).
export const REDIS_READY_TIMEOUT_MS = 10_000;

// Shutdown never waits longer than this on QueueEvents: closing a connection
// to a Redis that is gone would otherwise block SIGTERM forever.
export const REDIS_CLOSE_TIMEOUT_MS = 5_000;
