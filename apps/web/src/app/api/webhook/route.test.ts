import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import {
  resetMemoryDbForTests,
  saveMeeting,
  updateMeetingNotes,
} from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

function makeWebhookRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/webhook", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetMemoryDbForTests();
    resetRateLimitsForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects non-http URLs with 400", async () => {
    const res = await POST(
      makeWebhookRequest({ shareId: "abc", url: "ftp://example.com" })
    );
    expect(res.status).toBe(400);
  });

  it("posts action items to the target webhook URL", async () => {
    const saved = await saveMeeting({
      language: "en",
      speakers: {},
      highlights: [],
      transcript: [
        {
          id: "l1",
          text: "Ship on Friday.",
          speaker: 0,
          startMs: 0,
          endMs: 1_000,
          isFinal: true,
        },
      ],
    });
    await updateMeetingNotes(saved.share_id, {
      summary: "Ship Friday.",
      decisions: ["Ship Friday"],
      action_items: [{ task: "Deploy", owner: "Speaker 0", due: "Friday" }],
    });

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("ok", { status: 200 }));
    globalThis.fetch = mockFetch;

    const res = await POST(
      makeWebhookRequest({
        shareId: saved.share_id,
        url: "https://hooks.example.com/jira",
      })
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean };
    expect(data.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
