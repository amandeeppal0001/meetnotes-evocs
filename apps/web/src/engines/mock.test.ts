import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockEngine } from "./mock";
import type { EngineStatus, Line } from "./types";

describe("MockEngine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("replays fixture lines with partial and final events and speaker labels", async () => {
    const engine = new MockEngine();
    const statuses: EngineStatus[] = [];
    const partials: Line[] = [];
    const finals: Line[] = [];

    engine.on("status", (s) => statuses.push(s as EngineStatus));
    engine.on("partial", (line) => partials.push(line as Line));
    engine.on("final", (line) => finals.push(line as Line));

    await engine.start({} as MediaStream, { language: "en" });
    expect(statuses).toEqual(["connecting", "connected"]);

    await vi.advanceTimersByTimeAsync(30_000);

    expect(partials.length).toBe(6);
    expect(finals.length).toBe(6);
    expect(partials[0]?.isFinal).toBe(false);
    expect(finals[0]?.isFinal).toBe(true);
    expect(finals[0]?.speaker).toBe(0);
    expect(finals[1]?.speaker).toBe(1);
    expect(finals[0]?.startMs).toBeLessThan(finals[0]?.endMs ?? 0);

    await engine.stop();
    expect(statuses[statuses.length - 1]).toBe("stopped");
  });

  it("cancels pending emissions when stopped early", async () => {
    const engine = new MockEngine();
    const finals: Line[] = [];

    engine.on("final", (line) => finals.push(line as Line));

    await engine.start({} as MediaStream, { language: "en" });
    await vi.advanceTimersByTimeAsync(5_000);
    const countAtStop = finals.length;

    await engine.stop();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(countAtStop).toBe(1);
    expect(finals.length).toBe(1);
  });
});
