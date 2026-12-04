import { nanoid } from "nanoid";
import type { Line } from "@/engines/types";
import type { CreateMeetingInput, Highlight, Notes } from "./schema";
import type { SpeakerEvent } from "./speakerMapper";

export interface MeetingRecord {
  id: string;
  share_id: string;
  title: string | null;
  created_at: string;
  duration_ms: number | null;
  language: string;
  transcript: Line[];
  speakers: Record<string, string>;
  highlights: Highlight[];
  speaker_events?: SpeakerEvent[];
  notes: Notes | null;
}

const globalForDb = globalThis as unknown as {
  __meetnotesMemoryStore?: Map<string, MeetingRecord>;
};

const memoryStore =
  globalForDb.__meetnotesMemoryStore ??
  (globalForDb.__meetnotesMemoryStore = new Map<string, MeetingRecord>());

function getSupabaseConfig(): { url: string; serviceKey: string } | null {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return { url: url.replace(/\/+$/, ""), serviceKey };
}

function supabaseHeaders(serviceKey: string): Record<string, string> {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
}

/**
 * Persists a new meeting transcript and returns its generated share_id.
 */
export async function saveMeeting(
  input: CreateMeetingInput
): Promise<MeetingRecord> {
  const shareId = nanoid(10);
  const record: MeetingRecord = {
    id: crypto.randomUUID(),
    share_id: shareId,
    title: input.title ?? null,
    created_at: new Date().toISOString(),
    duration_ms: input.durationMs ?? null,
    language: input.language,
    transcript: input.transcript,
    speakers: input.speakers,
    highlights: input.highlights,
    speaker_events: input.speakerEvents,
    notes: null,
  };

  const sb = getSupabaseConfig();
  if (!sb) {
    memoryStore.set(shareId, record);
    return record;
  }

  const res = await fetch(`${sb.url}/rest/v1/meetings`, {
    method: "POST",
    headers: {
      ...supabaseHeaders(sb.serviceKey),
      Prefer: "return=representation",
    },
    body: JSON.stringify({
      share_id: record.share_id,
      title: record.title,
      duration_ms: record.duration_ms,
      language: record.language,
      transcript: record.transcript,
      speakers: record.speakers,
      highlights: record.highlights,
    }),
  });

  if (!res.ok) {
    throw new Error(`Supabase insert failed with status ${res.status}.`);
  }

  const rows = (await res.json()) as MeetingRecord[];
  const saved = rows[0] ?? record;
  memoryStore.set(shareId, saved);
  return saved;
}

/**
 * Fetches a meeting by its 10-char share_id.
 */
export async function getMeetingByShareId(
  shareId: string
): Promise<MeetingRecord | null> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return memoryStore.get(shareId) ?? null;
  }

  const params = new URLSearchParams({
    share_id: `eq.${shareId}`,
    select: "*",
    limit: "1",
  });

  const res = await fetch(`${sb.url}/rest/v1/meetings?${params.toString()}`, {
    method: "GET",
    headers: supabaseHeaders(sb.serviceKey),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Supabase fetch failed with status ${res.status}.`);
  }

  const rows = (await res.json()) as MeetingRecord[];
  return rows[0] ?? null;
}

/**
 * Updates the generated notes JSON on an existing meeting record.
 */
export async function updateMeetingNotes(
  shareId: string,
  notes: Notes
): Promise<void> {
  const existing = memoryStore.get(shareId);
  if (existing) {
    memoryStore.set(shareId, { ...existing, notes });
  }

  const sb = getSupabaseConfig();
  if (!sb) return;

  const params = new URLSearchParams({
    share_id: `eq.${shareId}`,
  });

  const res = await fetch(`${sb.url}/rest/v1/meetings?${params.toString()}`, {
    method: "PATCH",
    headers: supabaseHeaders(sb.serviceKey),
    body: JSON.stringify({ notes }),
  });

  if (!res.ok) {
    throw new Error(`Supabase update failed with status ${res.status}.`);
  }
}

/**
 * Lists up to `limit` most recent meetings for Q&A.
 */
export async function listRecentMeetings(
  limit = 10
): Promise<MeetingRecord[]> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return Array.from(memoryStore.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  const params = new URLSearchParams({
    select: "*",
    order: "created_at.desc",
    limit: String(limit),
  });

  const res = await fetch(`${sb.url}/rest/v1/meetings?${params.toString()}`, {
    method: "GET",
    headers: supabaseHeaders(sb.serviceKey),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Supabase list failed with status ${res.status}.`);
  }

  return (await res.json()) as MeetingRecord[];
}

/**
 * Clears in-memory meeting storage (for unit tests).
 */
export function resetMemoryDbForTests(): void {
  memoryStore.clear();
}
