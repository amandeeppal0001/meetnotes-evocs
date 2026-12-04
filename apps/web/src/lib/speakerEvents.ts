import type { SpeakerEvent } from "./speakerMapper";

const DEFAULT_EVENT_HOLD_SEC = 1.0;

/**
 * Normalizes a participant display name into a deterministic participantId.
 */
export function toParticipantId(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * Logs speaker activity { participantId, name, tStart, tEnd } in seconds from t0.
 */
export class SpeakerEventLogger {
  private events: SpeakerEvent[] = [];
  private t0Ms: number | null = null;

  setT0(t0Ms: number): void {
    this.t0Ms = t0Ms;
  }

  getT0(): number | null {
    return this.t0Ms;
  }

  reset(): void {
    this.events = [];
    this.t0Ms = null;
  }

  record(name: string, eventTsMs: number, holdSec = DEFAULT_EVENT_HOLD_SEC): void {
    const trimmed = name.trim();
    if (!trimmed || this.t0Ms === null) return;

    const tStart = Math.max(0, (eventTsMs - this.t0Ms) / 1000);
    const tEnd = tStart + Math.max(0.1, holdSec);
    const participantId = toParticipantId(trimmed);

    this.events.push({
      participantId,
      name: trimmed,
      tStart,
      tEnd,
    });
  }

  getEvents(): SpeakerEvent[] {
    return this.events;
  }
}
