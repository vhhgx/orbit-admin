import type { Logger } from "pino";

export class AsyncTaskQueue {
  private tail: Promise<void> = Promise.resolve();
  private accepting = true;
  private pending = 0;
  private running = 0;
  private completed = 0;
  private failed = 0;

  constructor(private readonly logger: Logger) {}

  enqueue(label: string, task: () => Promise<void>): void {
    if (!this.accepting) {
      this.logger.warn({ task: label }, "background task rejected during shutdown");
      return;
    }
    this.pending += 1;
    const next = this.tail.then(async () => {
      this.pending -= 1;
      this.running += 1;
      try {
        await task();
        this.completed += 1;
      } catch (error) {
        this.failed += 1;
        throw error;
      } finally {
        this.running -= 1;
      }
    });
    this.tail = next.catch((error: unknown) => {
      this.logger.error({ err: error, task: label }, "background task failed");
    });
  }

  async drain(): Promise<void> {
    while (true) {
      const pending = this.tail;
      await pending;
      if (pending === this.tail) return;
    }
  }

  async close(): Promise<void> {
    this.accepting = false;
    await this.drain();
  }

  snapshot(): Record<"pending" | "running" | "completed" | "failed", number> {
    return { pending: this.pending, running: this.running, completed: this.completed, failed: this.failed };
  }
}
