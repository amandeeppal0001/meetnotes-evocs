import { NextResponse } from "next/server";
import { saveMeeting } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { CreateMeetingInputSchema } from "@/lib/schema";
import { recordSttMinutes } from "@/lib/usage";

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const RATE_LIMIT = { limit: 20, windowMs: 60_000 };

/**
 * POST /api/meetings
 * Validates and persists a meeting transcript, returning a 10-char shareId.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`meetings:${ip}`, RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMITED",
        message: "Too many save requests. Please wait and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSec) },
      }
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_BODY_BYTES) {
      return NextResponse.json(
        {
          error: "PAYLOAD_TOO_LARGE",
          message: "Meeting payload exceeds the 2 MB limit.",
        },
        { status: 413 }
      );
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_BODY",
        message: "Unable to read request body.",
      },
      { status: 400 }
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      {
        error: "PAYLOAD_TOO_LARGE",
        message: "Meeting payload exceeds the 2 MB limit.",
      },
      { status: 413 }
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        message: "Request body must be valid JSON.",
      },
      { status: 400 }
    );
  }

  const parsed = CreateMeetingInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid meeting payload.",
      },
      { status: 400 }
    );
  }

  try {
    const meeting = await saveMeeting(parsed.data);
    if (
      (process.env.STT_PROVIDER ?? "mock") === "deepgram" &&
      parsed.data.durationMs &&
      parsed.data.durationMs > 0
    ) {
      recordSttMinutes(parsed.data.durationMs / 60_000);
    }
    return NextResponse.json({ shareId: meeting.share_id }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error: "DB_ERROR",
        message:
          err instanceof Error ? err.message : "Failed to save meeting.",
      },
      { status: 500 }
    );
  }
}
