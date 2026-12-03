const DEFAULT_DAILY_STT_MINUTES_CAP = 30;

const dailyMinutes = new Map<string, number>();

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Returns the configured daily Deepgram STT minutes cap.
 */
export function getDailySttCapMinutes(): number {
  const raw = process.env.DAILY_STT_MINUTES_CAP;
  if (!raw) return DEFAULT_DAILY_STT_MINUTES_CAP;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_DAILY_STT_MINUTES_CAP;
  }
  return parsed;
}

/**
 * Returns the number of STT minutes recorded for the given UTC date key.
 */
export function getUsedSttMinutes(dateKey: string = todayKey()): number {
  return dailyMinutes.get(dateKey) ?? 0;
}

/**
 * Returns true if a new STT session is allowed under the daily minutes cap.
 */
export function canStartSttSession(dateKey: string = todayKey()): boolean {
  return getUsedSttMinutes(dateKey) < getDailySttCapMinutes();
}

/**
 * Adds used STT minutes to the daily counter.
 */
export function recordSttMinutes(
  minutes: number,
  dateKey: string = todayKey()
): number {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return getUsedSttMinutes(dateKey);
  }
  const next = getUsedSttMinutes(dateKey) + minutes;
  dailyMinutes.set(dateKey, next);
  return next;
}

/**
 * Clears in-memory usage counters (for unit tests).
 */
export function resetUsageForTests(): void {
  dailyMinutes.clear();
}
