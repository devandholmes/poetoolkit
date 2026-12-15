/**
 * Header-driven rate limiting for GGG's APIs, so PoEToolkit never trips a 429 penalty.
 *
 * @module
 */
/** One rule from an `X-Rate-Limit-<Rule>` header: at most `maxHits` per `periodSeconds`, else a penalty. */
export interface RateLimitRule {
  maxHits: number;
  periodSeconds: number;
  penaltySeconds: number;
}

/** One entry from an `X-Rate-Limit-<Rule>-State` header. */
export interface RateLimitState {
  currentHits: number;
  periodSeconds: number;
  activePenaltySeconds: number;
}

/** Live status of one rate-limit window, for display in the Price Check panel. */
export interface RateLimitWindowStatus {
  policy: string;
  ruleName: string;
  currentHits: number;
  maxHits: number;
  periodSeconds: number;
  activePenaltySeconds: number;
}

/** All rate-limit windows plus when the next request may be sent. */
export interface RateLimitSnapshot {
  windows: RateLimitWindowStatus[];
  nextAllowedAtMs: number;
  isThrottled: boolean;
  waitMs: number;
}

/** Minimal `Headers` surface (case-insensitive `get`). */
export interface HeaderMapLike {
  /** Returns a header value, or `null`/`undefined` when absent. */
  get(name: string): string | null | undefined;
}

function parseTriples(raw: string | null | undefined): Array<[number, number, number]> {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [a, b, c] = part.split(':').map((n) => Number(n.trim()));
      return [a, b, c] as [number, number, number];
    })
    .filter(([a, b, c]) => Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c));
}

/**
 * Dynamic header-aware rate limiter for Grinding Gear Games' Trade2 API.
 * Parses `X-Rate-Limit-Rules`, `X-Rate-Limit-{Rule}`, `X-Rate-Limit-{Rule}-State`,
 * and `Retry-After` on every response to avoid triggering 429 penalties.
 */
export class GggDynamicRateLimiter {
  private windows = new Map<string, RateLimitWindowStatus & { updatedAtMs: number }>();
  private blockedUntilMs = 0;
  private queue: Promise<void> = Promise.resolve();
  private readonly safetyBufferMs: number;

  /** @param options - `safetyBufferMs` added to every computed wait (default 250 ms). */
  constructor(options?: { safetyBufferMs?: number }) {
    this.safetyBufferMs = options?.safetyBufferMs ?? 250;
  }

  /**
   * Serializes access and waits if any GGG rate-limit window is near exhaustion
   * or an active penalty/Retry-After cooldown is in effect.
   */
  async schedule<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      const waitMs = this.computeWaitMs(Date.now());
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      return await task();
    } finally {
      release();
    }
  }

  /**
   * Updates internal rate-limit buckets from GGG HTTP response headers.
   */
  updateFromHeaders(headers: HeaderMapLike, statusCode?: number, nowMs = Date.now()): void {
    const policy = headers.get('x-rate-limit-policy') ?? 'default';
    const retryAfterRaw = headers.get('retry-after');

    if (statusCode === 429 && retryAfterRaw) {
      const retrySec = Number(retryAfterRaw);
      if (Number.isFinite(retrySec) && retrySec > 0) {
        this.blockedUntilMs = Math.max(
          this.blockedUntilMs,
          nowMs + retrySec * 1000 + this.safetyBufferMs,
        );
      }
    }

    const rulesHeader = headers.get('x-rate-limit-rules');
    const ruleNames = rulesHeader
      ? rulesHeader
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
      : ['Ip', 'Account', 'Client'];

    for (const ruleName of ruleNames) {
      const lower = ruleName.toLowerCase();
      const limitTriples = parseTriples(headers.get(`x-rate-limit-${lower}`));
      const stateTriples = parseTriples(headers.get(`x-rate-limit-${lower}-state`));

      const count = Math.min(limitTriples.length, stateTriples.length);
      for (let i = 0; i < count; i++) {
        const [maxHits, periodSeconds] = limitTriples[i];
        const [currentHits, _statePeriod, activePenaltySeconds] = stateTriples[i];
        const key = `${policy}:${lower}:${periodSeconds}`;

        this.windows.set(key, {
          policy,
          ruleName,
          currentHits,
          maxHits,
          periodSeconds,
          activePenaltySeconds,
          updatedAtMs: nowMs,
        });

        if (activePenaltySeconds > 0) {
          this.blockedUntilMs = Math.max(
            this.blockedUntilMs,
            nowMs + activePenaltySeconds * 1000 + this.safetyBufferMs,
          );
        } else if (currentHits >= maxHits) {
          // Proactively pace before the next request hits 429
          const pacedMs = Math.ceil((periodSeconds / Math.max(maxHits, 1)) * 1000) + this.safetyBufferMs;
          this.blockedUntilMs = Math.max(this.blockedUntilMs, nowMs + pacedMs);
        } else if (maxHits > 1 && currentHits === maxHits - 1) {
          // Gentle pacing when 1 hit remains in a tight burst window
          const gentleMs = Math.min(1200, Math.ceil((periodSeconds / maxHits) * 500));
          this.blockedUntilMs = Math.max(this.blockedUntilMs, nowMs + gentleMs);
        }
      }
    }
  }

  /**
   * Milliseconds to wait before the next request is allowed.
   *
   * @param nowMs - Current time (injectable for tests).
   */
  computeWaitMs(nowMs = Date.now()): number {
    return Math.max(0, this.blockedUntilMs - nowMs);
  }

  /**
   * Returns every known window with hit counts decayed to `nowMs`.
   *
   * @param nowMs - Current time (injectable for tests).
   */
  getSnapshot(nowMs = Date.now()): RateLimitSnapshot {
    const waitMs = this.computeWaitMs(nowMs);
    const activeWindows: RateLimitWindowStatus[] = [];

    for (const win of this.windows.values()) {
      const elapsedSec = (nowMs - win.updatedAtMs) / 1000;
      const decayedHits = elapsedSec >= win.periodSeconds ? 0 : win.currentHits;
      activeWindows.push({
        policy: win.policy,
        ruleName: win.ruleName,
        currentHits: decayedHits,
        maxHits: win.maxHits,
        periodSeconds: win.periodSeconds,
        activePenaltySeconds: Math.max(0, Math.ceil(win.activePenaltySeconds - elapsedSec)),
      });
    }

    return {
      windows: activeWindows,
      nextAllowedAtMs: nowMs + waitMs,
      isThrottled: waitMs > 0,
      waitMs,
    };
  }
}
