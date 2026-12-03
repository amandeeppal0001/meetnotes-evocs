import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";
import { getMeetingByShareId, resetMemoryDbForTests } from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

function makeMeetingsRequest(body: unknown, ip = "127.0.0.1"): Request {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://localhost:3000/api/meetings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
    },
    body: payload,
  });
}

describe("POST /api/meetings", () => {
  beforeEach(() => {
    resetMemoryDbForTests();
    resetRateLimitsForTests();
  });

  it("validates payload and persists a meeting with a 10-char shareId", async () => {
    const res = await POST(
      makeMeetingsRequest({
        durationMs: 12_000,
        language: "en",
        speakers: { "0": "Alice" },
        transcript: [
          {
            id: "line-1",
            text: "Hello world",
            speaker: 0,
            startMs: 0,
            endMs: 1200,
            isFinal: true,
          },
        ],
      })
    );

    expect(res.status).toBe(201);
    const data = (await res.json()) as { shareId: string };
    expect(data.shareId).toHaveLength(10);

    const saved = await getMeetingByShareId(data.shareId);
    expect(saved?.speakers).toEqual({ "0": "Alice" });
    expect(saved?.transcript).toHaveLength(1);
  });

  it("rejects empty transcripts with 400 VALIDATION_ERROR", async () => {
    const res = await POST(
      makeMeetingsRequest({
        transcript: [],
      })
    );
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("VALIDATION_ERROR");
  });

  it("rejects payloads exceeding 2 MB with 413", async () => {
    const oversized = "a".repeat(2 * 1024 * 1024 + 100);
    const res = await POST(makeMeetingsRequest(oversized));
    expect(res.status).toBe(413);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("PAYLOAD_TOO_LARGE");
  });
});
