export interface SpeakerBridgeEvent {
  name: string;
  ts: number;
}

export interface ParticipantsBridgeEvent {
  names: string[];
  ts: number;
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
  return { name, ts };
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
