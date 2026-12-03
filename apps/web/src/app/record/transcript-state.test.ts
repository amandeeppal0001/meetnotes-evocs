import { describe, expect, it } from "vitest";
import {
  collectSpeakers,
  computeLagMs,
  formatTimestampMs,
  getSpeakerBadgeClass,
  getSpeakerLabel,
  mergeFinalLine,
} from "./transcript-state";
import type { Line } from "@/engines/types";

describe("transcript-state helpers", () => {
  it("formats milliseconds as MM:SS", () => {
    expect(formatTimestampMs(0)).toBe("00:00");
    expect(formatTimestampMs(4_900)).toBe("00:04");
    expect(formatTimestampMs(65_000)).toBe("01:05");
    expect(formatTimestampMs(-500)).toBe("00:00");
  });

  it("computes non-negative lag in ms", () => {
    expect(computeLagMs(10_500, 10_000, 200)).toBe(300);
    expect(computeLagMs(10_000, 10_000, 500)).toBe(0);
  });

  it("resolves custom speaker labels and deterministic badge classes", () => {
    expect(getSpeakerLabel(0, {})).toBe("Speaker 0");
    expect(getSpeakerLabel(0, { "0": "Alice" })).toBe("Alice");
    expect(getSpeakerLabel(1, { "1": "   " })).toBe("Speaker 1");
    expect(getSpeakerBadgeClass(0)).toBe(getSpeakerBadgeClass(5));
  });

  it("merges final lines without duplicating existing ids", () => {
    const line1: Line = {
      id: "l1",
      text: "Hello",
      speaker: 0,
      startMs: 0,
      endMs: 1000,
      isFinal: true,
    };
    const updated1: Line = { ...line1, text: "Hello world", isFinal: false };
    const line2: Line = {
      id: "l2",
      text: "Hi there",
      speaker: 1,
      startMs: 1100,
      endMs: 2000,
      isFinal: true,
    };

    const afterFirst = mergeFinalLine([], line1);
    const afterUpdate = mergeFinalLine(afterFirst, updated1);
    const afterSecond = mergeFinalLine(afterUpdate, line2);

    expect(afterSecond).toHaveLength(2);
    expect(afterSecond[0]?.text).toBe("Hello world");
    expect(afterSecond[0]?.isFinal).toBe(true);
    expect(collectSpeakers(afterSecond)).toEqual([0, 1]);
  });
});
