import { NextResponse } from "next/server";
import { z } from "zod";
import { listRecentMeetings } from "@/lib/db";
import { askPastMeetings, LlmError } from "@/lib/llm";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const AskInputSchema = z.object({
  question: z.string().trim().min(2).max(500),
});

const RATE_LIMIT = { limit: 15, windowMs: 60_000 };

/**
 * POST /api/ask
 * Answers a question across recent saved meeting transcripts.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`ask:${ip}`, RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many questions. Please wait." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = AskInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid question.",
      },
      { status: 400 }
    );
  }

  try {
    const meetings = await listRecentMeetings(10);
    const answer = await askPastMeetings(parsed.data.question, meetings);
    return NextResponse.json({ answer });
  } catch (err) {
    if (err instanceof LlmError) {
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status: err.code === "CONFIG_ERROR" ? 500 : 502 }
      );
    }
    return NextResponse.json(
      {
        error: "ASK_ERROR",
        message:
          err instanceof Error ? err.message : "Failed to answer question.",
      },
      { status: 500 }
    );
  }
}
