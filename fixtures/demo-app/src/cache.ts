// Cache TTL is tuned in seconds via the environment.
const DEFAULT_TTL_SECONDS = 60;

const cacheTtlSeconds = Number(process.env.CACHE_TTL ?? DEFAULT_TTL_SECONDS);

export function ttlSeconds(): number {
  return cacheTtlSeconds > 0 ? cacheTtlSeconds : DEFAULT_TTL_SECONDS;
}
