import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";
import { resetNotesCacheForTests } from "@/lib/cache";
import { resetMemoryDbForTests, saveMeeting } from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

function makeSummarizeRequest(body: unknown, ip = "127.0.0.1"): Request {
  return new Request("http://localhost:3000/api/summarize", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/summarize", () => {
  const originalLlmProvider = process.env.LLM_PROVIDER;

  beforeEach(() => {
    resetMemoryDbForTests();
    resetRateLimitsForTests();
    resetNotesCacheForTests();
    process.env.LLM_PROVIDER = "mock";
  });

  afterEach(() => {
    if (originalLlmProvider === undefined) {
      delete process.env.LLM_PROVIDER;
    } else {
      process.env.LLM_PROVIDER = originalLlmProvider;
    }
  });

  it("returns 400 on invalid shareId payload", async () => {
    const res = await POST(makeSummarizeRequest({ shareId: "" }));
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("VALIDATION_ERROR");
  });

  it("returns 404 when meeting does not exist", async () => {
    const res = await POST(makeSummarizeRequest({ shareId: "nonexistent" }));
    expect(res.status).toBe(404);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("NOT_FOUND");
  });

  it("generates and persists notes for an existing meeting", async () => {
    const saved = await saveMeeting({
      language: "en",
      speakers: { "0": "Alice" },
      highlights: [],
      transcript: [
        {
          id: "l1",
          text: "Let's ship on Friday.",
          speaker: 0,
          startMs: 0,
          endMs: 2_000,
          isFinal: true,
        },
      ],
    });

    const res = await POST(
      makeSummarizeRequest({ shareId: saved.share_id })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      summary: string;
      decisions: string[];
      action_items: unknown[];
    };
    expect(data.summary.length).toBeGreaterThan(0);
    expect(Array.isArray(data.decisions)).toBe(true);
    expect(Array.isArray(data.action_items)).toBe(true);
  });

  it("enforces rate limiting with 429", async () => {
    for (let i = 0; i < 15; i += 1) {
      await POST(makeSummarizeRequest({ shareId: "missing" }, "10.0.0.5"));
    }
    const blocked = await POST(
      makeSummarizeRequest({ shareId: "missing" }, "10.0.0.5")
    );
    expect(blocked.status).toBe(429);
    const data = (await blocked.json()) as { error: string };
    expect(data.error).toBe("RATE_LIMITED");
  });
});
