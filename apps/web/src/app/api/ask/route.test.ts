import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";
import { resetMemoryDbForTests, saveMeeting } from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

function makeAskRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/ask", () => {
  const originalLlmProvider = process.env.LLM_PROVIDER;

  beforeEach(() => {
    resetMemoryDbForTests();
    resetRateLimitsForTests();
    process.env.LLM_PROVIDER = "mock";
  });

  afterEach(() => {
    if (originalLlmProvider === undefined) {
      delete process.env.LLM_PROVIDER;
    } else {
      process.env.LLM_PROVIDER = originalLlmProvider;
    }
  });

  it("rejects too-short questions with 400", async () => {
    const res = await POST(makeAskRequest({ question: "a" }));
    expect(res.status).toBe(400);
  });

  it("answers questions from saved meetings in mock mode", async () => {
    await saveMeeting({
      language: "en",
      speakers: {},
      highlights: [],
      transcript: [
        {
          id: "l1",
          text: "We decided pricing will be free tier only.",
          speaker: 0,
          startMs: 0,
          endMs: 2_000,
          isFinal: true,
        },
      ],
    });

    const res = await POST(
      makeAskRequest({ question: "What did we decide on pricing?" })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { answer: string };
    expect(data.answer).toContain("pricing");
  });
});
