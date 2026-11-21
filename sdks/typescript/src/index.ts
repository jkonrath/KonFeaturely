// The KonFeaturely SDK for TypeScript and JavaScript.
//
// It asks the API for every flag at once (POST /v1/evaluate/batch), keeps the
// answers in memory, and answers `isEnabled()` and `getValue()` from that copy,
// so checking a flag never waits on the network. If the API can't be reached,
// you get the last answers it gave, or your default values if it never answered.
//
// No dependencies: it needs only a global `fetch` (Node 18+, Deno, Bun, and
// browsers) or one passed in the options.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A variation's value. Its type matches the flag's type. */
export type FlagValue = boolean | string | number | JsonValue[] | { [key: string]: JsonValue };

export type AttributeValue = string | number | boolean | string[];

/** The user, device, or anything else you're evaluating flags for. */
export interface Context {
  /** A stable, unique identifier, such as a user ID. Rollouts bucket on it by default. */
  key: string;
  /** Anything rules can target, such as email, country, or plan. */
  attributes?: Record<string, AttributeValue>;
}

export type Reason = "RULE_MATCH" | "ROLLOUT" | "DEFAULT" | "OFF" | "FLAG_NOT_FOUND";

/** One flag's result, exactly as the API returns it. */
export interface EvaluationResult {
  flag: string;
  value: FlagValue | null;
  variation: string | null;
  reason: Reason;
  rule_id: string | null;
}

export interface KonFeaturelyOptions {
  /** A client key (`kf_ck_...`) or a server key (`kf_sk_...`). */
  apiKey: string;
  /** The project's ID or key, such as `demo`. */
  project: string;
  /** The environment's ID or key, such as `production`. */
  environment: string;
  /** Defaults to https://konfeaturely.vercel.app. */
  baseUrl?: string;
  /**
   * How often to fetch fresh flags, in milliseconds. Also how long `evaluate()`
   * keeps a context's flags before asking again. Defaults to 60000 (one
   * minute). 0 turns background refreshing off.
   */
  refreshInterval?: number;
  /** How long to wait for the API before giving up, in milliseconds. Defaults to 5000. */
  timeout?: number;
  /** A `fetch` to use instead of the global one. */
  fetch?: typeof fetch;
  /** Called whenever a request fails. The SDK keeps going with cached or default values. */
  onError?: (error: KonFeaturelyError) => void;
}

/** A failed request to the API. Flag checks never throw it; it's passed to `onError`. */
export class KonFeaturelyError extends Error {
  /** The HTTP status, or undefined when the API couldn't be reached. */
  readonly status?: number;
  /** The API's error code, such as `invalid_api_key`. */
  readonly code?: string;
  /** The API's request ID (`req_...`), useful when asking for help. */
  readonly requestId?: string;

  constructor(message: string, details: { status?: number; code?: string; requestId?: string; cause?: unknown } = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "KonFeaturelyError";
    this.status = details.status;
    this.code = details.code;
    this.requestId = details.requestId;
  }
}

function sameType(value: unknown, fallback: unknown): boolean {
  if (fallback === null || fallback === undefined) return true;
  if (Array.isArray(fallback)) return Array.isArray(value);
  if (typeof fallback === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return typeof value === typeof fallback;
}

/** A snapshot of every flag's result for one context. */
export class Flags {
  private readonly results: Map<string, EvaluationResult>;

  constructor(
    results: EvaluationResult[] = [],
    /** When the API answered, or null if it never has (every flag gets its default). */
    readonly fetchedAt: Date | null = null,
  ) {
    this.results = new Map(results.map((r) => [r.flag, r]));
  }

  /** True when the flag's value is `true`. Returns `fallback` if the flag is unknown or not a boolean. */
  isEnabled(flag: string, fallback = false): boolean {
    return this.getValue(flag, fallback);
  }

  /**
   * The flag's value. Returns `fallback` if the flag is unknown, the API hasn't
   * answered, or the value isn't the same type as `fallback`.
   */
  getValue<T extends FlagValue | null>(flag: string, fallback: T): T {
    const result = this.results.get(flag);
    if (!result || result.reason === "FLAG_NOT_FOUND" || result.value === null) return fallback;
    return sameType(result.value, fallback) ? (result.value as T) : fallback;
  }

  /** The full result for a flag (value, variation, reason, rule), or undefined if it's unknown. */
  getDetail(flag: string): EvaluationResult | undefined {
    return this.results.get(flag);
  }

  /** Every flag's value, keyed by flag key. */
  all(): Record<string, FlagValue | null> {
    const out: Record<string, FlagValue | null> = {};
    for (const [key, r] of this.results) out[key] = r.value;
    return out;
  }
}

const DEFAULT_BASE_URL = "https://konfeaturely.vercel.app";
const MAX_CACHED_CONTEXTS = 1000;
const RETRY_AFTER_FAILURE_MS = 5_000;

type CacheEntry = { flags: Flags; expiresAt: number; pending?: Promise<Flags> };

function contextKey(context: Context): string {
  const attributes = context.attributes ?? {};
  const sorted = Object.keys(attributes)
    .sort()
    .map((k) => [k, attributes[k]]);
  return JSON.stringify([context.key, sorted]);
}

/**
 * The KonFeaturely client. Create one per app and reuse it.
 *
 * In a browser, mobile, or desktop app (one user at a time), call
 * `identify(user)` once, then check flags with `isEnabled()` and `getValue()`.
 * In a server handling many users, call `evaluate(user)` on each request; it
 * caches each user's flags for `refreshInterval`.
 */
export class KonFeaturely {
  private readonly options: Required<Omit<KonFeaturelyOptions, "onError" | "fetch">> & {
    onError?: KonFeaturelyOptions["onError"];
  };
  private readonly fetchFn: typeof fetch;
  private context: Context | null = null;
  private current = new Flags();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<(flags: Flags) => void>();
  private readonly cache = new Map<string, CacheEntry>();
  private closed = false;

  constructor(options: KonFeaturelyOptions) {
    if (!options.apiKey) throw new Error("KonFeaturely: apiKey is required.");
    if (!options.project) throw new Error("KonFeaturely: project is required.");
    if (!options.environment) throw new Error("KonFeaturely: environment is required.");
    this.options = {
      apiKey: options.apiKey,
      project: options.project,
      environment: options.environment,
      baseUrl: (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
      refreshInterval: options.refreshInterval ?? 60_000,
      timeout: options.timeout ?? 5_000,
      onError: options.onError,
    };
    const fetchFn = options.fetch ?? globalThis.fetch;
    if (!fetchFn) throw new Error("KonFeaturely: no global fetch. Pass one in the `fetch` option.");
    this.fetchFn = fetchFn.bind(globalThis);
  }

  // ---- One user at a time (browsers, mobile and desktop apps, scripts) ----

  /**
   * Sets the current user and loads their flags. Resolves once the API answers
   * or fails; it never rejects. Then refreshes in the background every
   * `refreshInterval`.
   */
  async identify(context: Context): Promise<Flags> {
    this.context = context;
    this.current = new Flags();
    const flags = await this.refresh();
    this.startTimer();
    return flags;
  }

  /** Fetches the current user's flags now. Keeps the old ones if the request fails. */
  async refresh(): Promise<Flags> {
    const context = this.context;
    if (!context) throw new Error("KonFeaturely: call identify(context) before refresh().");
    try {
      const flags = await this.fetchFlags(context);
      if (this.context === context && !this.closed) {
        this.current = flags;
        for (const listener of this.listeners) listener(flags);
      }
    } catch (error) {
      this.report(error);
    }
    return this.current;
  }

  /** True when the flag is on for the current user. */
  isEnabled(flag: string, fallback = false): boolean {
    return this.current.isEnabled(flag, fallback);
  }

  /** The flag's value for the current user, or `fallback`. */
  getValue<T extends FlagValue | null>(flag: string, fallback: T): T {
    return this.current.getValue(flag, fallback);
  }

  /** The flag's full result for the current user. */
  getDetail(flag: string): EvaluationResult | undefined {
    return this.current.getDetail(flag);
  }

  /** The current user's flags. */
  flags(): Flags {
    return this.current;
  }

  /** Calls `listener` each time fresh flags arrive. Returns a function that stops it. */
  onChange(listener: (flags: Flags) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- Many users (servers) ----

  /**
   * Every flag for one context. Answers from cache when the context was
   * evaluated in the last `refreshInterval`. If the API fails, returns the last
   * answer for this context, or a snapshot where every flag gets its default.
   * Never rejects.
   */
  async evaluate(context: Context): Promise<Flags> {
    const key = contextKey(context);
    const now = Date.now();
    const entry = this.cache.get(key);
    if (entry && entry.expiresAt > now) return entry.flags;
    if (entry?.pending) return entry.pending;

    const pending = this.fetchFlags(context)
      .then((flags) => {
        this.remember(key, { flags, expiresAt: Date.now() + this.options.refreshInterval });
        return flags;
      })
      .catch((error) => {
        this.report(error);
        const stale = this.cache.get(key);
        if (!stale) return new Flags();
        delete stale.pending;
        // Wait a little before asking again, so an outage doesn't add a request to every call.
        stale.expiresAt = Date.now() + Math.min(RETRY_AFTER_FAILURE_MS, this.options.refreshInterval);
        return stale.flags;
      });
    if (entry) entry.pending = pending;
    else this.remember(key, { flags: new Flags(), expiresAt: 0, pending });
    return pending;
  }

  /** Stops background refreshing and drops cached flags. */
  close(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
    this.cache.clear();
  }

  // ---- Internals ----

  private remember(key: string, entry: CacheEntry) {
    this.cache.delete(key);
    this.cache.set(key, entry);
    while (this.cache.size > MAX_CACHED_CONTEXTS) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private startTimer() {
    if (this.timer || this.closed || this.options.refreshInterval <= 0) return;
    this.timer = setInterval(() => void this.refresh(), this.options.refreshInterval);
    // In Node, don't keep the process alive just to refresh flags.
    (this.timer as { unref?: () => void }).unref?.();
  }

  private report(error: unknown) {
    const err =
      error instanceof KonFeaturelyError
        ? error
        : new KonFeaturelyError(`KonFeaturely: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    if (this.options.onError) this.options.onError(err);
  }

  private async fetchFlags(context: Context): Promise<Flags> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeout);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.options.baseUrl}/v1/evaluate/batch`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          project: this.options.project,
          environment: this.options.environment,
          context,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      const timedOut = controller.signal.aborted;
      throw new KonFeaturelyError(
        timedOut
          ? `KonFeaturely: no answer from the API within ${this.options.timeout} ms.`
          : "KonFeaturely: couldn't reach the API.",
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
    }

    const body = (await res.json().catch(() => null)) as
      | { data?: EvaluationResult[]; error?: { code?: string; message?: string; request_id?: string } }
      | null;
    if (!res.ok || !body || !Array.isArray(body.data)) {
      throw new KonFeaturelyError(`KonFeaturely: ${body?.error?.message ?? `the API returned ${res.status}.`}`, {
        status: res.status,
        code: body?.error?.code,
        requestId: body?.error?.request_id ?? res.headers.get("X-Request-Id") ?? undefined,
      });
    }
    return new Flags(body.data, new Date());
  }
}

export default KonFeaturely;
