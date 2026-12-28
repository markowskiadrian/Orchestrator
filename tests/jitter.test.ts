import { describe, expect, it } from "vitest";
import { orderWithJitterShuffle, randomJitterMs, runSequentiallyWithJitter } from "../electron/core/jitter";

describe("jitter", () => {
  it("computes bounded random jitter delays", () => {
    expect(randomJitterMs(1000, 3000, () => 0)).toBe(1000);
    expect(randomJitterMs(1000, 3000, () => 0.5)).toBe(2000);
    expect(randomJitterMs(1000, 3000, () => 1)).toBe(3000);
  });

  it("keeps priority item first and preserves all items when shuffling", () => {
    const items = ["a", "b", "c", "active", "d"];
    const ordered = orderWithJitterShuffle(items, (x) => x === "active", () => 0.3);
    expect(ordered[0]).toBe("active");
    expect([...ordered].sort()).toEqual([...items].sort());
  });

  it("runs single item with zero sleep calls", async () => {
    const ran: string[] = [];
    const sleeps: number[] = [];
    await runSequentiallyWithJitter(
      ["only"],
      async (item) => { ran.push(item); },
      { sleep: async (ms) => { sleeps.push(ms); } }
    );
    expect(ran).toEqual(["only"]);
    expect(sleeps).toEqual([]);
  });

  it("runs multiple items strictly sequentially with n-1 bounded delays", async () => {
    const events: string[] = [];
    const delays: number[] = [];
    const seq = [0.2, 0.8];
    let idx = 0;

    await runSequentiallyWithJitter(
      ["a", "b", "c"],
      async (item) => {
        events.push(`start:${item}`);
        await Promise.resolve();
        events.push(`end:${item}`);
      },
      {
        minMs: 1000,
        maxMs: 2000,
        rand: () => seq[idx++] ?? 0.5,
        sleep: async (ms) => {
          delays.push(ms);
          events.push(`sleep:${ms}`);
        }
      }
    );

    expect(delays).toEqual([1200, 1800]);
    expect(events).toEqual([
      "start:a",
      "end:a",
      "sleep:1200",
      "start:b",
      "end:b",
      "sleep:1800",
      "start:c",
      "end:c"
    ]);
  });

  it("stops early when shouldStop becomes true", async () => {
    let stop = false;
    const ran: string[] = [];
    const sleeps: number[] = [];

    await runSequentiallyWithJitter(
      ["a", "b", "c"],
      async (item) => {
        ran.push(item);
        if (item === "b") stop = true;
      },
      {
        sleep: async (ms) => { sleeps.push(ms); },
        shouldStop: () => stop
      }
    );

    expect(ran).toEqual(["a", "b"]);
    expect(sleeps).toHaveLength(1);
  });
});
