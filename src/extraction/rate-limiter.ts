/** Spaces requests to at most `rps` per second and runs at most `concurrency` at once. */
export class RateLimiter {
  private nextSlot = 0;
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(
    private readonly rps: number,
    private readonly concurrency: number,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      const wait = this.reserveSlot();
      if (wait > 0) await sleep(wait);
      return await fn();
    } finally {
      this.release();
    }
  }

  private reserveSlot(): number {
    const interval = 1000 / this.rps;
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + interval;
    return slot - now;
  }

  private acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((res) => this.queue.push(() => (this.active++, res())));
  }

  private release(): void {
    this.active--;
    this.queue.shift()?.();
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
