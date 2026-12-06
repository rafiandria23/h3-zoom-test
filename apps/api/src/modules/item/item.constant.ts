import type { JobsOptions } from 'bullmq';

// A transient failure (a DB blip, a worker restart) would otherwise leave the
// item `pending` forever: retry with backoff (1 s, 2 s) before giving up.
export const ITEM_PROCESS_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
};
