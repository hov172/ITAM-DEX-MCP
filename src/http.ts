// Small HTTP helper for the ITAM/DEX client: timeout plus retry on 429 and 5xx.

/** A whole number from the environment at or above `min`; anything else (blank, "abc", negative) is the fallback, never NaN. */
export function positiveIntEnv(name: string, fallback: number, min = 1): number {
  if (!process.env[name]?.trim()) return fallback; // unset or blank: Number("") is 0 and would pass a min of 0
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

const REQUEST_TIMEOUT_MS = positiveIntEnv("ITAMDEX_TIMEOUT_MS", 30_000);
const MAX_RETRIES = positiveIntEnv("ITAMDEX_MAX_RETRIES", 3, 0);
const MAX_RETRY_AFTER_MS = 30_000; // an upstream "Retry-After: 3600" must not park a tool call for an hour: it is returned instead of retried
const REPEATABLE_METHODS = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(readonly upstream: string, readonly status: number, readonly bodyExcerpt: string) {
    super(`${upstream} ${status}`);
  }
}

/**
 * Retry 429 and 5xx with Retry-After / exponential backoff. A POST or PATCH may already have been
 * applied when a timeout, network error or 5xx comes back, so repeating it could create a second
 * record: those are tried once. A 429 is a refusal before any work, so it is the one answer that is
 * safe to retry for every method.
 */
export async function fetchWithRetry(upstream: string, url: string, init: RequestInit): Promise<Response> {
  const repeatable = REPEATABLE_METHODS.has((init.method ?? "GET").toUpperCase());
  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const retryable = res.status === 429 || (repeatable && res.status >= 500);
      if (retryable && attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        // A cooldown longer than the wait budget is returned as is: retrying sooner would burn every retry before it ends.
        if (Number.isFinite(retryAfter) && retryAfter * 1000 > MAX_RETRY_AFTER_MS) return res;
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : Math.min(1000 * 2 ** attempt, 10_000);
        await res.body?.cancel();
        await sleep(delayMs);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (!repeatable || attempt >= MAX_RETRIES) break;
      await sleep(Math.min(1000 * 2 ** attempt, 10_000));
    }
  }
  throw new Error(`${upstream} request failed after ${repeatable ? MAX_RETRIES + 1 : 1} attempt${repeatable && MAX_RETRIES > 0 ? "s" : ""}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}
