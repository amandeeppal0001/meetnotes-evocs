import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { recordSttMinutes, resetUsageForTests } from "@/lib/usage";

function makeRequest(ip = "127.0.0.1"): Request {
  return new Request("http://localhost:3000/api/deepgram-token", {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });
}

describe("POST /api/deepgram-token", () => {
  const originalProvider = process.env.STT_PROVIDER;
  const originalCap = process.env.DAILY_STT_MINUTES_CAP;

  beforeEach(() => {
    resetRateLimitsForTests();
    resetUsageForTests();
    process.env.STT_PROVIDER = "mock";
    delete process.env.DAILY_STT_MINUTES_CAP;
  });

  afterEach(() => {
    if (originalProvider === undefined) {
      delete process.env.STT_PROVIDER;
    } else {
      process.env.STT_PROVIDER = originalProvider;
    }
    if (originalCap === undefined) {
      delete process.env.DAILY_STT_MINUTES_CAP;
    } else {
      process.env.DAILY_STT_MINUTES_CAP = originalCap;
    }
  });

  it("returns a mock token by default", async () => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      token: string;
      expiresIn: number;
      provider: string;
    };
    expect(body.token).toBe("mock-token");
    expect(body.expiresIn).toBe(60);
    expect(body.provider).toBe("mock");
  });

  it("returns 429 when daily STT minutes cap is exceeded", async () => {
    process.env.DAILY_STT_MINUTES_CAP = "5";
    recordSttMinutes(5);

    const res = await POST(makeRequest());
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("DAILY_CAP_EXCEEDED");
  });

  it("returns 429 when rate limit is exceeded", async () => {
    for (let i = 0; i < 10; i += 1) {
      const ok = await POST(makeRequest("10.0.0.1"));
      expect(ok.status).toBe(200);
    }
    const blocked = await POST(makeRequest("10.0.0.1"));
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: string };
    expect(body.error).toBe("RATE_LIMITED");
  });
});
