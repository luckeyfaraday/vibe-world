/**
 * Autosave: every 30s and on document visibilitychange (hidden).
 * Saves are debounced so overlapping work cannot interleave, and requestSave
 * never blocks the caller — in-flight work is tracked internally.
 */

export const AUTOSAVE_INTERVAL_MS = 30_000;

export interface AutosaveDocument {
  visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface AutosaveOptions {
  /** Interval between timed saves. Default 30_000. */
  readonly intervalMs?: number;
  /** Document-like surface for visibilitychange. Optional in headless tests. */
  readonly document?: AutosaveDocument | null;
  /** Wall-clock scheduler (injectable for tests). */
  readonly setInterval?: typeof setInterval;
  readonly clearInterval?: typeof clearInterval;
  /** Called when a save attempt rejects (after classification by the save fn). */
  readonly onError?: (error: unknown) => void;
}

/**
 * Schedules non-blocking, non-interleaved saves.
 * `save` must perform the actual IndexedDB write and return a Promise.
 */
export class AutosaveController {
  private readonly saveFn: () => Promise<void>;
  private readonly intervalMs: number;
  private readonly doc: AutosaveDocument | null;
  private readonly setIntervalFn: typeof setInterval;
  private readonly clearIntervalFn: typeof clearInterval;
  private readonly onError: ((error: unknown) => void) | undefined;

  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private inFlight: Promise<void> | null = null;
  private pending = false;
  private readonly onVisibility = (): void => {
    if (this.doc?.visibilityState === "hidden") {
      this.requestSave();
    }
  };

  constructor(saveFn: () => Promise<void>, options: AutosaveOptions = {}) {
    this.saveFn = saveFn;
    this.intervalMs = options.intervalMs ?? AUTOSAVE_INTERVAL_MS;
    this.doc = options.document === undefined
      ? (typeof document !== "undefined" ? document : null)
      : options.document;
    this.setIntervalFn = options.setInterval ?? setInterval;
    this.clearIntervalFn = options.clearInterval ?? clearInterval;
    this.onError = options.onError;
  }

  /** Whether a save is currently executing. */
  get saving(): boolean {
    return this.inFlight !== null;
  }

  /** Whether another save is queued behind the in-flight one. */
  get queued(): boolean {
    return this.pending;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = this.setIntervalFn(() => {
      this.requestSave();
    }, this.intervalMs);
    this.doc?.addEventListener("visibilitychange", this.onVisibility);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer);
      this.timer = null;
    }
    this.doc?.removeEventListener("visibilitychange", this.onVisibility);
  }

  /**
   * Request a save. Returns immediately; never awaits the write.
   * Concurrent requests coalesce: at most one save runs, then one follow-up
   * if anything was requested while it was in flight.
   */
  requestSave(): void {
    void this.enqueue();
  }

  /**
   * Flush: request a save and wait until the queue is idle.
   * Still serializes through the same debounced path (no interleaving).
   */
  async flush(): Promise<void> {
    this.pending = true;
    await this.enqueue();
    while (this.inFlight) {
      await this.inFlight;
    }
  }

  private enqueue(): Promise<void> {
    if (this.inFlight) {
      this.pending = true;
      return this.inFlight;
    }

    const run = async (): Promise<void> => {
      this.pending = false;
      try {
        await this.saveFn();
      } catch (error) {
        this.onError?.(error);
      }
    };

    const chain = run().then(async () => {
      this.inFlight = null;
      if (this.pending) {
        await this.enqueue();
      }
    });

    this.inFlight = chain;
    return chain;
  }
}
