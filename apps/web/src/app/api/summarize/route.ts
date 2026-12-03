import { NextResponse } from "next/server";
import { getMeetingByShareId, updateMeetingNotes } from "@/lib/db";
import { LlmError, summarizeTranscript } from "@/lib/llm";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { SummarizeInputSchema } from "@/lib/schema";

const MAX_BODY_BYTES = 64 * 1024; // 64 KB
const RATE_LIMIT = { limit: 15, windowMs: 60_000 };

/**
 * POST /api/summarize
 * Generates structured notes for a saved meeting using Gemini 2.5 (or mock),
 * stores them on the meeting record, and returns the notes JSON.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`summarize:${ip}`, RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many summarize requests. Please wait and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSec) },
      }
    );
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json(
      { error: "INVALID_BODY", message: "Unable to read request body." },
      { status: 400 }
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "PAYLOAD_TOO_LARGE", message: "Request body too large." },
      { status: 413 }
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = SummarizeInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid shareId.",
      },
      { status: 400 }
    );
  }

  const meeting = await getMeetingByShareId(parsed.data.shareId);
  if (!meeting) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Meeting not found." },
      { status: 404 }
    );
  }

  if (meeting.notes) {
    return NextResponse.json(meeting.notes);
  }

  try {
    const notes = await summarizeTranscript(
      meeting.transcript,
      meeting.speakers
    );
    await updateMeetingNotes(meeting.share_id, notes);
    return NextResponse.json(notes);
  } catch (err) {
    if (err instanceof LlmError) {
      const status = err.code === "CONFIG_ERROR" ? 500 : 502;
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status }
      );
    }
    return NextResponse.json(
      {
        error: "SUMMARIZE_ERROR",
        message:
          err instanceof Error ? err.message : "Failed to summarize meeting.",
      },
      { status: 500 }
    );
  }
}
