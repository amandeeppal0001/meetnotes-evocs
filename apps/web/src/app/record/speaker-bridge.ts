export interface SpeakerBridgeEvent {
  name: string;
  ts: number;
  source?: "caption" | "active_tile";
}

export interface SpeakerTimelineEntry {
  startMs: number;
  endMs: number;
  name: string;
}

export interface ParticipantsBridgeEvent {
  names: string[];
  ts: number;
}

export interface BridgePingEvent {
  platform: string;
  ts: number;
}

/**
 * Validates and extracts a MEETNOTES_PING heartbeat from the Chrome extension.
 */
export function parseBridgePingMessage(data: unknown): BridgePingEvent | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (
    record.source !== "meetnotes-extension" ||
    record.type !== "MEETNOTES_PING" ||
    typeof record.platform !== "string"
  ) {
    return null;
  }
  const ts = typeof record.ts === "number" ? record.ts : Date.now();
  return { platform: record.platform, ts };
}

/**
 * Validates and extracts a MEETNOTES_PARTICIPANTS message posted by the Chrome extension bridge.
 */
export function parseParticipantsBridgeMessage(
  data: unknown
): ParticipantsBridgeEvent | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  if (
    record.source !== "meetnotes-extension" ||
    record.type !== "MEETNOTES_PARTICIPANTS" ||
    !Array.isArray(record.names)
  ) {
    return null;
  }

  const names = record.names
    .filter((n): n is string => typeof n === "string")
    .map((n) => n.trim().slice(0, 80))
    .filter(Boolean);

  if (names.length === 0) return null;

  const ts = typeof record.ts === "number" ? record.ts : Date.now();
  return { names, ts };
}

/**
 * Validates and extracts a MEETNOTES_SPEAKER message posted by the Chrome extension bridge.
 */
export function parseSpeakerBridgeMessage(
  data: unknown
): SpeakerBridgeEvent | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  if (
    record.source !== "meetnotes-extension" ||
    record.type !== "MEETNOTES_SPEAKER" ||
    typeof record.name !== "string"
  ) {
    return null;
  }

  const name = record.name.trim().slice(0, 80);
  if (!name) return null;

  const ts = typeof record.ts === "number" ? record.ts : Date.now();
  const source =
    record.sourceType === "caption" || record.kind === "caption"
      ? "caption"
      : undefined;
  return { name, ts, source };
}

/**
 * Applies an extension-detected speaker name to a Deepgram speaker ID
 * unless the user has already manually renamed that speaker ID.
 */
export function applyAutoSpeakerName(
  current: Record<string, string>,
  manualKeys: ReadonlySet<string>,
  speakerId: number,
  detectedName: string
): Record<string, string> {
  const key = String(speakerId);
  const trimmed = detectedName.trim();
  if (!trimmed || manualKeys.has(key)) {
    return current;
  }
  if (current[key] === trimmed) {
    return current;
  }
  return {
    ...current,
    [key]: trimmed,
  };
}

/**
 * Assigns unmapped speaker IDs to detected call participants in order,
 * skipping any speaker IDs that already have a name or were manually edited.
 */
export function mapParticipantsToSpeakers(
  current: Record<string, string>,
  manualKeys: ReadonlySet<string>,
  speakerIds: number[],
  participantNames: string[]
): Record<string, string> {
  if (speakerIds.length === 0 || participantNames.length === 0) {
    return current;
  }

  const usedNames = new Set(
    Object.values(current)
      .map((v) => v.trim())
      .filter(Boolean)
  );
  const available = participantNames
    .map((n) => n.trim())
    .filter((n) => n && !usedNames.has(n));

  if (available.length === 0) {
    return current;
  }

  let changed = false;
  const next = { ...current };
  let idx = 0;

  for (const id of speakerIds) {
    const key = String(id);
    if (manualKeys.has(key) || next[key]?.trim()) {
      continue;
    }
    const candidate = available[idx];
    if (!candidate) break;
    next[key] = candidate;
    idx += 1;
    changed = true;
  }

  return changed ? next : current;
}

const DEFAULT_INTERVAL_HOLD_MS = 1_500;
const MERGE_GAP_MS = 2_500;

/**
 * Appends or extends a timestamped active-speaker interval (ms relative to sessionStart).
 */
export function appendSpeakerTimeline(
  timeline: SpeakerTimelineEntry[],
  relMs: number,
  name: string
): SpeakerTimelineEntry[] {
  const safeMs = Math.max(0, Math.round(relMs));
  const trimmed = name.trim();
  if (!trimmed) return timeline;

  const last = timeline[timeline.length - 1];
  if (last && last.name === trimmed && safeMs - last.endMs <= MERGE_GAP_MS) {
    const updated: SpeakerTimelineEntry = {
      ...last,
      endMs: Math.max(last.endMs, safeMs + DEFAULT_INTERVAL_HOLD_MS),
    };
    return [...timeline.slice(0, -1), updated];
  }

  const nextTimeline = [...timeline];
  if (last && last.endMs > safeMs) {
    nextTimeline[nextTimeline.length - 1] = {
      ...last,
      endMs: Math.max(last.startMs, safeMs),
    };
  }

  nextTimeline.push({
    startMs: safeMs,
    endMs: safeMs + DEFAULT_INTERVAL_HOLD_MS,
    name: trimmed,
  });
  return nextTimeline;
}

/**
 * Resolves the active speaker name for a transcript line [startMs, endMs]
 * by finding the timeline interval with maximum overlap (or nearest within tolerance).
 */
export function resolveLineSpeakerFromTimeline(
  lineStartMs: number,
  lineEndMs: number,
  timeline: SpeakerTimelineEntry[],
  toleranceMs = 1_500
): string | null {
  if (timeline.length === 0) return null;

  let bestName: string | null = null;
  let bestOverlap = 0;

  for (const entry of timeline) {
    const overlap =
      Math.min(lineEndMs, entry.endMs) - Math.max(lineStartMs, entry.startMs);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestName = entry.name;
    }
  }

  if (bestName) return bestName;

  // Fallback: nearest interval within toleranceMs
  let nearestName: string | null = null;
  let nearestDistance = toleranceMs;
  for (const entry of timeline) {
    const dist =
      lineEndMs < entry.startMs
        ? entry.startMs - lineEndMs
        : lineStartMs > entry.endMs
          ? lineStartMs - entry.endMs
          : 0;
    if (dist <= nearestDistance) {
      nearestDistance = dist;
      nearestName = entry.name;
    }
  }

  return nearestName;
}
