export type Line = {
  id: string;
  text: string;
  speaker: number;
  startMs: number;
  endMs: number;
  isFinal: boolean;
};

export type EngineEvent = "partial" | "final" | "error" | "status";

export type EngineStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "stopped"
  | "error";

export type EngineEventHandler = (e: unknown) => void;

export interface TranscriptionEngine {
  start(stream: MediaStream, opts: { language: string }): Promise<void>;
  stop(): Promise<void>;
  on(event: EngineEvent, cb: EngineEventHandler): void;
}
