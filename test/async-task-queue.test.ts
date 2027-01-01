import pino from "pino";
import { describe, expect, it } from "vitest";
import { AsyncTaskQueue } from "../src/shared/async-task-queue.js";

describe("AsyncTaskQueue", () => {
  it("returns from enqueue before work completes and drains queued tasks in order", async () => {
    const queue = new AsyncTaskQueue(pino({ level: "silent" }));
    const events: string[] = [];
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => { release = resolve; });

    queue.enqueue("first", async () => { events.push("first-start"); await blocked; events.push("first-end"); });
    queue.enqueue("second", async () => { events.push("second"); });
    await Promise.resolve();
    expect(events).toEqual(["first-start"]);

    release?.();
    await queue.close();
    expect(events).toEqual(["first-start", "first-end", "second"]);
  });
});
