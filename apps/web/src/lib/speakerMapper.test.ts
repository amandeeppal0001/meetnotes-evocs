import { describe, expect, it } from "vitest";
import {
  assign,
  buildTranscript,
  computeScores,
  mergeSpeakerEvents,
  tuneLag,
  type SpeakerEvent,
  type WordTiming,
} from "./speakerMapper";
import type { Line } from "@/engines/types";

function makeWords(
  speaker: number,
  startSec: number,
  count: number,
  wordDur = 0.5
): WordTiming[] {
  const words: WordTiming[] = [];
  for (let i = 0; i < count; i += 1) {
    const s = startSec + i * wordDur;
    words.push({ speaker, start: s, end: s + wordDur });
  }
  return words;
}

describe("speakerMapper", () => {
  it("clean case: maps 2 speakers accurately and updates transcript", () => {
    const words = [
      ...makeWords(0, 0, 12), // 0..6s
      ...makeWords(1, 7, 12), // 7..13s
    ];
    const events: SpeakerEvent[] = [
      { participantId: "p1", name: "Alice", tStart: 0, tEnd: 6 },
      { participantId: "p2", name: "Bob", tStart: 7, tEnd: 13 },
    ];

    const result = assign(words, events, 0);
    expect(result.mapping).toEqual({ 0: "Alice", 1: "Bob" });
    expect(result.details[0]?.accepted).toBe(true);
    expect(result.details[1]?.accepted).toBe(true);

    const lines: Line[] = [
      { id: "1", text: "Hi", speaker: 0, startMs: 0, endMs: 6000, isFinal: true },
      { id: "2", text: "Hey", speaker: 1, startMs: 7000, endMs: 13000, isFinal: true },
    ];
    const mapped = buildTranscript(lines, result.mapping);
    expect(mapped[0]?.speakerName).toBe("Alice");
    expect(mapped[1]?.speakerName).toBe("Bob");
  });

  it("lag case: auto-tunes LAG between 0 and 0.8s and merges gaps < 0.3s", () => {
    // Deepgram words shifted +0.4s relative to extension events
    const words = [
      ...makeWords(0, 0.4, 12), // 0.4..6.4s
      ...makeWords(1, 7.4, 12), // 7.4..13.4s
    ];
    const events: SpeakerEvent[] = [
      { participantId: "p1", name: "Alice", tStart: 0, tEnd: 3.0 },
      // Gap = 0.2s (< 0.3s) -> should merge into 0..6.0s
      { participantId: "p1", name: "Alice", tStart: 3.2, tEnd: 6.0 },
      { participantId: "p2", name: "Bob", tStart: 7.0, tEnd: 13.0 },
    ];

    const merged = mergeSpeakerEvents(events);
    expect(merged).toHaveLength(2);
    expect(tuneLag(words, events)).toBeCloseTo(0.4, 1);

    const result = assign(words, events);
    expect(result.lagSec).toBeCloseTo(0.4, 1);
    expect(result.mapping).toEqual({ 0: "Alice", 1: "Bob" });
  });

  it("overlap case: skips words where 2+ participants are active at once", () => {
    const words = [
      ...makeWords(0, 0, 12), // 0..6s (Alice only)
      ...makeWords(1, 6, 4),  // 6..8s (Both Alice & Bob active -> skipped!)
      ...makeWords(1, 8, 12), // 8..14s (Bob only)
    ];
    const events: SpeakerEvent[] = [
      { participantId: "p1", name: "Alice", tStart: 0, tEnd: 8 },
      { participantId: "p2", name: "Bob", tStart: 6, tEnd: 14 },
    ];

    const { scores } = computeScores(words, events, 0);
    expect(scores[1]?.p1 ?? 0).toBe(0);
    expect(scores[1]?.p2).toBeCloseTo(6, 5);

    const result = assign(words, events, 0);
    expect(result.mapping).toEqual({ 0: "Alice", 1: "Bob" });
  });

  it("split-speaker case: maps extra speaker IDs (> participants) to best name", () => {
    const words = [
      ...makeWords(0, 0, 12),  // 0..6s Alice
      ...makeWords(1, 7, 12),  // 7..13s Bob
      ...makeWords(2, 14, 12), // 14..20s Alice again (split speaker!)
    ];
    const events: SpeakerEvent[] = [
      { participantId: "p1", name: "Alice", tStart: 0, tEnd: 6 },
      { participantId: "p2", name: "Bob", tStart: 7, tEnd: 13 },
      { participantId: "p1", name: "Alice", tStart: 14, tEnd: 20 },
    ];

    const result = assign(words, events, 0);
    expect(result.mapping).toEqual({ 0: "Alice", 1: "Bob", 2: "Alice" });
  });

  it("low-data case: rejects mapping when scoredSeconds < 5 and keeps Speaker N", () => {
    const words = makeWords(0, 0, 4); // only 2.0 seconds (< 5s)
    const events: SpeakerEvent[] = [
      { participantId: "p1", name: "Alice", tStart: 0, tEnd: 2 },
    ];

    const result = assign(words, events, 0);
    expect(result.mapping).toEqual({});
    expect(result.details[0]?.accepted).toBe(false);

    const lines: Line[] = [
      {
        id: "1",
        text: "Short",
        speaker: 0,
        speakerName: "Stale",
        startMs: 0,
        endMs: 2000,
        isFinal: true,
      },
    ];
    const fallback = buildTranscript(lines, result.mapping);
    expect(fallback[0]?.speakerName).toBeUndefined();
  });
});
