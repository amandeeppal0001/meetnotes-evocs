import expectedFixture from "../../../../fixtures/expected.json";
import type {
  EngineEvent,
  EngineEventHandler,
  EngineStatus,
  Line,
  TranscriptionEngine,
} from "./types";

export interface MockEngineOptions {
  lines?: Line[];
  speedMultiplier?: number;
}

/**
 * Replays a saved transcript fixture with realistic partial and final timing.
 */
export class MockEngine implements TranscriptionEngine {
  private readonly lines: Line[];
  private readonly speedMultiplier: number;
  private readonly listeners = new Map<EngineEvent, Set<EngineEventHandler>>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;

  constructor(options: MockEngineOptions = {}) {
    this.lines = options.lines ?? (expectedFixture as Line[]);
    this.speedMultiplier = options.speedMultiplier ?? 1;
  }

  on(event: EngineEvent, cb: EngineEventHandler): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);
  }

  async start(
    _stream: MediaStream,
    opts: { language: string }
  ): Promise<void> {
    void _stream;
    void opts;

    this.clearTimers();
    this.running = true;
    this.emitStatus("connecting");
    this.emitStatus("connected");

    const scale = this.speedMultiplier > 0 ? this.speedMultiplier : 1;

    for (const line of this.lines) {
      const words = line.text.trim().split(/\s+/);
      const midIndex = Math.max(1, Math.ceil(words.length / 2));
      const partialText = words.slice(0, midIndex).join(" ");

      const partialDelay = Math.max(0, Math.round(line.startMs / scale));
      const finalDelay = Math.max(
        partialDelay + 50,
        Math.round(line.endMs / scale)
      );

      this.timers.push(
        setTimeout(() => {
          if (!this.running) return;
          this.emit("partial", {
            ...line,
            text: partialText,
            isFinal: false,
          } satisfies Line);
        }, partialDelay)
      );

      this.timers.push(
        setTimeout(() => {
          if (!this.running) return;
          this.emit("final", {
            ...line,
            isFinal: true,
          } satisfies Line);
        }, finalDelay)
      );
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.clearTimers();
    this.emitStatus("stopped");
  }

  private clearTimers(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
  }

  private emitStatus(status: EngineStatus): void {
    this.emit("status", status);
  }

  private emit(event: EngineEvent, payload: unknown): void {
    const handlers = this.listeners.get(event);
    if (!handlers) return;
    for (const handler of handlers) {
      handler(payload);
    }
  }
}
