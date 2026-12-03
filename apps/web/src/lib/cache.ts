import { createHash } from "crypto";
import type { Notes } from "./schema";

const notesCache = new Map<string, Notes>();

/**
 * Computes a deterministic SHA-256 cache key for an LLM summarization call.
 */
export function computeSummarizeCacheKey(
  transcript: string,
  prompt: string,
  model: string
): string {
  return createHash("sha256")
    .update(`${model}\n${prompt}\n${transcript}`)
    .digest("hex");
}

/**
 * Returns cached notes for the given hash if present.
 */
export function getCachedNotes(key: string): Notes | undefined {
  return notesCache.get(key);
}

/**
 * Stores validated notes in the in-memory hash cache.
 */
export function setCachedNotes(key: string, notes: Notes): void {
  notesCache.set(key, notes);
}

/**
 * Clears the in-memory notes cache (for unit tests).
 */
export function resetNotesCacheForTests(): void {
  notesCache.clear();
}
