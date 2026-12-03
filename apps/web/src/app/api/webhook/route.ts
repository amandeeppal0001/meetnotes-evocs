import { NextResponse } from "next/server";
import { z } from "zod";
import { getMeetingByShareId } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const WebhookInputSchema = z.object({
  shareId: z.string().min(1).max(32),
  url: z
    .string()
    .url()
    .refine(
      (val) => val.startsWith("https://") || val.startsWith("http://"),
      "Webhook URL must use http or https."
    ),
});

const RATE_LIMIT = { limit: 10, windowMs: 60_000 };

/**
 * POST /api/webhook
 * Sends structured meeting notes and action items to an external webhook URL (e.g. Jira/ADO).
 */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const rate = checkRateLimit(`webhook:${ip}`, RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many webhook requests." },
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

  const parsed = WebhookInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid webhook request.",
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

  try {
    const res = await fetch(parsed.data.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shareId: meeting.share_id,
        title: meeting.title ?? "MeetNotes Summary",
        summary: meeting.notes?.summary ?? "",
        decisions: meeting.notes?.decisions ?? [],
        action_items: meeting.notes?.action_items ?? [],
      }),
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          error: "WEBHOOK_FAILED",
          message: `Webhook endpoint returned status ${res.status}.`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, status: res.status });
  } catch {
    return NextResponse.json(
      {
        error: "WEBHOOK_FAILED",
        message: "Failed to reach webhook endpoint.",
      },
      { status: 502 }
    );
  }
}
