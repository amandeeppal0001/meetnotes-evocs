import type { Line } from "@/engines/types";

export interface NotesPayload {
  summary: string;
  decisions: string[];
  action_items: Array<{
    task: string;
    owner: string | null;
    due: string | null;
  }>;
}

const SPEAKER_BADGE_CLASSES = [
  "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  "bg-sky-500/15 text-sky-300 border-sky-500/30",
  "bg-amber-500/15 text-amber-300 border-amber-500/30",
  "bg-violet-500/15 text-violet-300 border-violet-500/30",
  "bg-rose-500/15 text-rose-300 border-rose-500/30",
] as const;

/**
 * Formats milliseconds into MM:SS (e.g. 65000 -> "01:05").
 */
export function formatTimestampMs(ms: number): string {
  const safeSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Computes live transcription lag in milliseconds: now - (sessionStartMs + endMs).
 */
export function computeLagMs(
  nowMs: number,
  sessionStartMs: number,
  lineEndMs: number
): number {
  return Math.max(0, Math.round(nowMs - (sessionStartMs + lineEndMs)));
}

/**
 * Returns the display label for a speaker index using optional custom overrides.
 */
export function getSpeakerLabel(
  speaker: number,
  overrides: Record<string, string> = {}
): string {
  const custom = overrides[String(speaker)]?.trim();
  return custom || `Speaker ${speaker}`;
}

/**
 * Returns deterministic Tailwind badge classes for a speaker index.
 */
export function getSpeakerBadgeClass(speaker: number): string {
  const index = Math.abs(speaker) % SPEAKER_BADGE_CLASSES.length;
  return SPEAKER_BADGE_CLASSES[index] ?? SPEAKER_BADGE_CLASSES[0];
}

/**
 * Returns deterministic Tailwind badge classes for a speaker display name.
 */
export function getSpeakerBadgeClassForLabel(
  label: string,
  fallbackSpeaker = 0
): string {
  const trimmed = label.trim();
  if (!trimmed || /^Speaker \d+$/i.test(trimmed)) {
    return getSpeakerBadgeClass(fallbackSpeaker);
  }
  let hash = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    hash = (hash * 31 + trimmed.charCodeAt(i)) | 0;
  }
  return getSpeakerBadgeClass(Math.abs(hash));
}

/**
 * Collects unique speaker display names in order of appearance as people speak.
 */
export function collectSpokenNames(
  lines: Line[],
  overrides: Record<string, string> = {}
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const line of lines) {
    const name =
      line.speakerName?.trim() || getSpeakerLabel(line.speaker, overrides);
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

function isSameSpeaker(a: Line, b: Line): boolean {
  const nameA = a.speakerName?.trim().toLowerCase();
  const nameB = b.speakerName?.trim().toLowerCase();
  if (nameA && nameB) {
    return nameA === nameB;
  }
  if (nameA || nameB) {
    return false;
  }
  return a.speaker === b.speaker;
}

/**
 * Merges an incoming final line into the finalized transcript list:
 * - Updates in place if an entry with the same id already exists.
 * - Appends to the previous line if the same speaker is still speaking.
 * - Starts a new line only when a different speaker speaks.
 */
export function mergeFinalLine(lines: Line[], incoming: Line): Line[] {
  const normalized: Line = { ...incoming, isFinal: true };
  const existingIndex = lines.findIndex((item) => item.id === normalized.id);
  if (existingIndex !== -1) {
    const next = [...lines];
    next[existingIndex] = normalized;
    return next;
  }

  const last = lines[lines.length - 1];
  if (last && isSameSpeaker(last, normalized)) {
    const mergedText = [last.text.trim(), normalized.text.trim()]
      .filter(Boolean)
      .join(" ");
    const next = [...lines];
    next[next.length - 1] = {
      ...last,
      text: mergedText,
      endMs: Math.max(last.endMs, normalized.endMs),
    };
    return next;
  }

  return [...lines, normalized];
}

/**
 * Collects unique sorted speaker IDs present in a transcript.
 */
export function collectSpeakers(lines: Line[]): number[] {
  const unique = new Set<number>();
  for (const line of lines) {
    unique.add(line.speaker);
  }
  return Array.from(unique).sort((a, b) => a - b);
}
