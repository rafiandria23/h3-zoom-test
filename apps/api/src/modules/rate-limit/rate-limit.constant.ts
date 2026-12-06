// Namespaces rate-limit keys away from BullMQ's `bull:` keys.
export const RATE_LIMIT_KEY_PREFIX = 'throttle:';

/**
 * One fixed window per key, atomically. KEYS[1] counts hits and expires with
 * the window; KEYS[2] marks a block. ARGV: window ms, limit, block ms.
 * Returns { hits, ms until the window resets, ms until the block lifts }.
 * Mirrors @nestjs/throttler's in-memory storage: a hit past the limit blocks
 * for the block duration, and the count restarts once the block lifts.
 */
export const RATE_LIMIT_INCREMENT_SCRIPT = `
local blockTtl = redis.call('PTTL', KEYS[2])
if blockTtl > 0 then
  return {tonumber(ARGV[2]) + 1, blockTtl, blockTtl}
end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  redis.call('DEL', KEYS[1])
  return {hits, tonumber(ARGV[3]), tonumber(ARGV[3])}
end
return {hits, ttl, 0}
`;
