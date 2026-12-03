import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetNotesCacheForTests } from "./cache";
import { LlmError, summarizeTranscript } from "./llm";
import type { Line } from "@/engines/types";

const SAMPLE_LINES: Line[] = [
  {
    id: "l1",
    text: "Let's ship MeetNotes on Friday.",
    speaker: 0,
    startMs: 0,
    endMs: 2500,
    isFinal: true,
  },
];

describe("summarizeTranscript", () => {
  const originalProvider = process.env.LLM_PROVIDER;

  beforeEach(() => {
    resetNotesCacheForTests();
    process.env.LLM_PROVIDER = "mock";
  });

  afterEach(() => {
    if (originalProvider === undefined) {
      delete process.env.LLM_PROVIDER;
    } else {
      process.env.LLM_PROVIDER = originalProvider;
    }
  });

  it("returns validated fixture notes in mock mode", async () => {
    const notes = await summarizeTranscript(SAMPLE_LINES, { "0": "Alice" });
    expect(notes.summary.length).toBeGreaterThan(0);
    expect(Array.isArray(notes.decisions)).toBe(true);
    expect(Array.isArray(notes.action_items)).toBe(true);
  });

  it("retries once on invalid JSON and caches valid result by SHA-256", async () => {
    process.env.LLM_PROVIDER = "gemini";
    const validPayload = JSON.stringify({
      summary: "Team agreed to ship Friday.",
      decisions: ["Ship Friday"],
      action_items: [{ task: "Deploy app", owner: "Alice", due: "Friday" }],
    });

    const generateText = vi
      .fn<(prompt: string) => Promise<string>>()
      .mockResolvedValueOnce("not valid json {")
      .mockResolvedValueOnce(validPayload);

    const first = await summarizeTranscript(
      SAMPLE_LINES,
      { "0": "Alice" },
      { generateText }
    );
    expect(first.summary).toBe("Team agreed to ship Friday.");
    expect(generateText).toHaveBeenCalledTimes(2);

    // Second identical call should hit cache without calling generator again.
    const second = await summarizeTranscript(
      SAMPLE_LINES,
      { "0": "Alice" },
      { generateText }
    );
    expect(second).toEqual(first);
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it("throws typed LlmError when JSON remains invalid after retry", async () => {
    process.env.LLM_PROVIDER = "gemini";
    const generateText = vi
      .fn<(prompt: string) => Promise<string>>()
      .mockResolvedValue("still invalid");

    await expect(
      summarizeTranscript(SAMPLE_LINES, {}, { generateText })
    ).rejects.toMatchObject({
      name: "LlmError",
      code: "INVALID_OUTPUT",
    } satisfies Partial<LlmError>);
    expect(generateText).toHaveBeenCalledTimes(2);
  });
});
