export type Line = {
  id: string;
  text: string;
  speaker: number;
  speakerName?: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
};

export type EngineEvent =
  | "partial"
  | "final"
  | "error"
  | "status"
  | "t0"
  | "words";

export type EngineStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "stopped"
  | "error";

export type EngineEventHandler = (e: unknown) => void;

export interface EngineStartOptions {
  language: string;
  micStream?: MediaStream | null;
  tabStream?: MediaStream | null;
}

export interface TranscriptionEngine {
  start(stream: MediaStream, opts: EngineStartOptions): Promise<void>;
  stop(): Promise<void>;
  on(event: EngineEvent, cb: EngineEventHandler): void;
}
