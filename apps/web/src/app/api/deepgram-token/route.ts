import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { canStartSttSession, getDailySttCapMinutes, getUsedSttMinutes } from "@/lib/usage";

const DeepgramGrantSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().optional(),
});

const TOKEN_TTL_SECONDS = 60;
const RATE_LIMIT = { limit: 10, windowMs: 60_000 };

/**
 * POST /api/deepgram-token
 * Returns a short-lived token for browser WebSocket streaming (or a mock token in mock mode).
 */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`deepgram-token:${ip}`, RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many token requests. Please wait and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSec) },
      }
    );
  }

  if (!canStartSttSession()) {
    return NextResponse.json(
      {
        error: "DAILY_CAP_EXCEEDED",
        message: `Daily STT cap of ${getDailySttCapMinutes()} minutes reached (used ${getUsedSttMinutes().toFixed(1)} min).`,
      },
      { status: 429 }
    );
  }

  const provider = process.env.STT_PROVIDER ?? "mock";
  if (provider === "mock") {
    return NextResponse.json({
      token: "mock-token",
      expiresIn: TOKEN_TTL_SECONDS,
      provider: "mock",
    });
  }

  if (provider !== "deepgram") {
    return NextResponse.json(
      {
        error: "CONFIG_ERROR",
        message: `Unsupported STT_PROVIDER: ${provider}`,
      },
      { status: 500 }
    );
  }

  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey || apiKey === "your_deepgram_key_here") {
    return NextResponse.json(
      {
        error: "CONFIG_ERROR",
        message: "DEEPGRAM_API_KEY is not configured in .env.local.",
      },
      { status: 500 }
    );
  }

  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl_seconds: TOKEN_TTL_SECONDS }),
    });

    if (!res.ok) {
      let detail = "";
      try {
        const errBody = await res.text();
        if (errBody) {
          detail = ` (${errBody.slice(0, 200)})`;
        }
      } catch {
        // Ignore body read error.
      }
      return NextResponse.json(
        {
          error: "UPSTREAM_ERROR",
          message: `Deepgram token grant failed with status ${res.status}${detail}`,
        },
        { status: 502 }
      );
    }

    const json: unknown = await res.json();
    const parsed = DeepgramGrantSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "UPSTREAM_ERROR",
          message: "Deepgram token grant returned an unexpected payload.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      token: parsed.data.access_token,
      expiresIn: parsed.data.expires_in ?? TOKEN_TTL_SECONDS,
      provider: "deepgram",
    });
  } catch {
    return NextResponse.json(
      {
        error: "UPSTREAM_ERROR",
        message: "Failed to reach Deepgram token endpoint.",
      },
      { status: 502 }
    );
  }
}
