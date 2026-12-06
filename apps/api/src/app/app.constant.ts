// A readiness probe answers within this, or reports the API not ready: a
// Redis or Postgres call can otherwise wait out a reconnect indefinitely.
export const READINESS_TIMEOUT_MS = 2_000;
