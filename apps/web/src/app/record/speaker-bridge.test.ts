import { describe, expect, it } from "vitest";
import {
  appendSpeakerTimeline,
  applyAutoSpeakerName,
  mapParticipantsToSpeakers,
  parseSpeakerBridgeMessage,
  resolveLineSpeakerFromTimeline,
} from "./speaker-bridge";

describe("speaker-bridge", () => {
  it("parses valid MEETNOTES_SPEAKER window messages and ignores others", () => {
    expect(parseSpeakerBridgeMessage(null)).toBeNull();
    expect(
      parseSpeakerBridgeMessage({ source: "other", type: "MEETNOTES_SPEAKER", name: "Alice" })
    ).toBeNull();
    expect(
      parseSpeakerBridgeMessage({
        source: "meetnotes-extension",
        type: "MEETNOTES_SPEAKER",
        name: "   ",
      })
    ).toBeNull();

    const parsed = parseSpeakerBridgeMessage({
      source: "meetnotes-extension",
      type: "MEETNOTES_SPEAKER",
      name: "  Alice Johnson  ",
      ts: 12345,
    });
    expect(parsed).toEqual({ name: "Alice Johnson", ts: 12345 });
  });

  it("maps auto speaker names without overwriting manual edits", () => {
    const manual = new Set<string>(["0"]);
    const initial = { "0": "Custom Host" };

    // Speaker 0 was manually edited -> should not be overwritten
    const unchanged = applyAutoSpeakerName(initial, manual, 0, "Alice");
    expect(unchanged).toEqual({ "0": "Custom Host" });

    // Speaker 1 was not manually edited -> should be mapped
    const updated = applyAutoSpeakerName(unchanged, manual, 1, "Bob");
    expect(updated).toEqual({ "0": "Custom Host", "1": "Bob" });
  });

  it("maps unmapped speaker IDs to call participants without overwriting existing ones", () => {
    const manual = new Set<string>(["0"]);
    const mapped = mapParticipantsToSpeakers(
      { "0": "Amandeep Pal" },
      manual,
      [0, 1],
      ["Amandeep Pal", "Neeraj Jha"]
    );
    expect(mapped).toEqual({ "0": "Amandeep Pal", "1": "Neeraj Jha" });
  });

  it("attributes transcript lines accurately across 5+ speakers via timestamped timeline", () => {
    let timeline = appendSpeakerTimeline([], 0, "Alice");
    timeline = appendSpeakerTimeline(timeline, 3_000, "Bob");
    timeline = appendSpeakerTimeline(timeline, 6_000, "Charlie");
    timeline = appendSpeakerTimeline(timeline, 9_000, "Diana");
    timeline = appendSpeakerTimeline(timeline, 12_000, "Neeraj");

    expect(resolveLineSpeakerFromTimeline(200, 1_200, timeline)).toBe("Alice");
    expect(resolveLineSpeakerFromTimeline(3_100, 4_400, timeline)).toBe("Bob");
    expect(resolveLineSpeakerFromTimeline(6_200, 7_100, timeline)).toBe("Charlie");
    expect(resolveLineSpeakerFromTimeline(9_050, 10_200, timeline)).toBe("Diana");
    expect(resolveLineSpeakerFromTimeline(12_100, 13_000, timeline)).toBe("Neeraj");
  });
});
