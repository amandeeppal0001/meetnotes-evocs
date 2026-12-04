import { z } from "zod";
import {
  createAudioMix,
  createStereoAudioMix,
  type MixedAudioGraph,
} from "@/audio/mixer";
import { attachPcmWorklet } from "@/audio/worklet";
import type {
  EngineEvent,
  EngineEventHandler,
  EngineStartOptions,
  EngineStatus,
  Line,
  TranscriptionEngine,
} from "./types";

const TokenResponseSchema = z.object({
  token: z.string().min(1),
});

export interface DeepgramWord {
  word: string;
  punctuated_word?: string;
  speaker?: number;
  start: number;
  end: number;
}

export interface DeepgramResultsMessage {
  type?: string;
  is_final?: boolean;
  start?: number;
  duration?: number;
  channel_index?: number[];
  channel?: {
    alternatives?: Array<{
      transcript?: string;
      words?: DeepgramWord[];
    }>;
  };
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export interface DeepgramEngineDeps {
  fetchToken?: () => Promise<string>;
  createWebSocket?: (url: string, protocols: string[]) => WebSocketLike;
  attachAudio?: (
    stream: MediaStream,
    onChunk: (pcm: ArrayBuffer) => void,
    opts?: { micStream?: MediaStream | null; tabStream?: MediaStream | null }
  ) => Promise<() => Promise<void>>;
  reconnectBaseMs?: number;
  maxReconnectAttempts?: number;
}

const WS_OPEN = 1;
const MAX_BUFFERED_CHUNKS = 150; // ~15s at 100ms/chunk
const KEEPALIVE_INTERVAL_MS = 5_000;

/**
 * Builds the Deepgram Nova-3 streaming WebSocket URL with diarization
 * (and multichannel=true when stereo channels === 2).
 */
export function buildDeepgramUrl(
  language: string,
  channels: 1 | 2 = 1
): string {
  const params = new URLSearchParams({
    model: "nova-3",
    language: language || "en",
    encoding: "linear16",
    sample_rate: "16000",
    channels: String(channels),
    diarize: "true",
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    endpointing: "300",
    utterance_end_ms: "1000",
  });
  if (channels === 2) {
    params.set("multichannel", "true");
  }
  return `wss://api.deepgram.com/v1/listen?${params.toString()}`;
}

/**
 * Groups consecutive Deepgram words by speaker ID into Line objects.
 * In stereo multichannel mode:
 *   - Channel 0 (Mic) -> speaker 0 (always local user)
 *   - Channel 1 (Tab) -> speaker 1 + word.speaker (remote speakers, never colliding with 0)
 */
export function groupDeepgramWordsToLines(
  msg: DeepgramResultsMessage,
  isMultichannel = false
): Line[] {
  const alt = msg.channel?.alternatives?.[0];
  if (!alt) return [];

  const channelIdx = msg.channel_index?.[0] ?? 0;
  const mapSpeaker = (rawSpeaker: number): number => {
    if (!isMultichannel) return rawSpeaker;
    return channelIdx === 0 ? 0 : 1 + rawSpeaker;
  };

  const isFinal = Boolean(msg.is_final);
  const words = alt.words ?? [];

  if (words.length === 0) {
    const text = alt.transcript?.trim() ?? "";
    if (!text) return [];
    const startMs = Math.max(0, Math.round((msg.start ?? 0) * 1000));
    const endMs = Math.max(
      startMs,
      Math.round(((msg.start ?? 0) + (msg.duration ?? 0)) * 1000)
    );
    const speaker = mapSpeaker(0);
    return [
      {
        id: `dg-ch${channelIdx}-${startMs}-${speaker}`,
        text,
        speaker,
        startMs,
        endMs,
        isFinal,
      },
    ];
  }

  const lines: Line[] = [];
  let currentSpeaker = mapSpeaker(words[0]?.speaker ?? 0);
  let currentWords: string[] = [];
  let segmentStartMs = Math.max(0, Math.round((words[0]?.start ?? 0) * 1000));
  let segmentEndMs = Math.max(
    segmentStartMs,
    Math.round((words[0]?.end ?? 0) * 1000)
  );

  for (const word of words) {
    const speaker = mapSpeaker(word.speaker ?? 0);
    const token = (word.punctuated_word ?? word.word).trim();
    if (!token) continue;

    const wordStartMs = Math.max(0, Math.round(word.start * 1000));
    const wordEndMs = Math.max(wordStartMs, Math.round(word.end * 1000));

    if (speaker !== currentSpeaker && currentWords.length > 0) {
      lines.push({
        id: `dg-ch${channelIdx}-${segmentStartMs}-${currentSpeaker}`,
        text: currentWords.join(" "),
        speaker: currentSpeaker,
        startMs: segmentStartMs,
        endMs: segmentEndMs,
        isFinal,
      });
      currentSpeaker = speaker;
      currentWords = [token];
      segmentStartMs = wordStartMs;
      segmentEndMs = wordEndMs;
    } else {
      if (currentWords.length === 0) {
        segmentStartMs = wordStartMs;
      }
      currentWords.push(token);
      segmentEndMs = wordEndMs;
    }
  }

  if (currentWords.length > 0) {
    lines.push({
      id: `dg-ch${channelIdx}-${segmentStartMs}-${currentSpeaker}`,
      text: currentWords.join(" "),
      speaker: currentSpeaker,
      startMs: segmentStartMs,
      endMs: segmentEndMs,
      isFinal,
    });
  }

  return lines;
}

/**
 * Extracts word-level { speaker, start, end } timings (seconds from t0)
 * from a Deepgram Results message, respecting multichannel speaker offsets.
 */
export function extractDeepgramWordTimings(
  msg: DeepgramResultsMessage,
  isMultichannel = false
): Array<{ speaker: number; start: number; end: number }> {
  const words = msg.channel?.alternatives?.[0]?.words;
  if (!words || words.length === 0) return [];

  const channelIdx = msg.channel_index?.[0] ?? 0;
  return words.map((w) => {
    const rawSpeaker = w.speaker ?? 0;
    const speaker = isMultichannel
      ? channelIdx === 0
        ? 0
        : 1 + rawSpeaker
      : rawSpeaker;
    return {
      speaker,
      start: Math.max(0, w.start),
      end: Math.max(w.start, w.end),
    };
  });
}

async function defaultFetchToken(): Promise<string> {
  const res = await fetch("/api/deepgram-token", { method: "POST" });
  const json: unknown = await res.json();
  if (!res.ok) {
    const msg =
      typeof json === "object" && json !== null && "message" in json
        ? String((json as { message: unknown }).message)
        : `Token request failed (${res.status})`;
    throw new Error(msg);
  }
  const parsed = TokenResponseSchema.parse(json);
  return parsed.token;
}

async function defaultAttachAudio(
  stream: MediaStream,
  onChunk: (pcm: ArrayBuffer) => void,
  opts?: { micStream?: MediaStream | null; tabStream?: MediaStream | null }
): Promise<() => Promise<void>> {
  const hasStereo =
    Boolean(opts?.micStream?.getAudioTracks().length) &&
    Boolean(opts?.tabStream?.getAudioTracks().length);

  const mix: MixedAudioGraph = hasStereo
    ? await createStereoAudioMix(opts?.micStream, opts?.tabStream)
    : await createAudioMix([stream]);

  const detachWorklet = await attachPcmWorklet(
    mix.audioContext,
    mix.mixNode,
    onChunk,
    mix.channels
  );
  return async () => {
    detachWorklet();
    await mix.close();
  };
}

/**
 * Browser-side Deepgram Nova-3 streaming engine using short-lived tokens,
 * AudioWorklet PCM chunks, KeepAlive, and automatic reconnect with audio buffering.
 */
export class DeepgramEngine implements TranscriptionEngine {
  private readonly listeners = new Map<EngineEvent, Set<EngineEventHandler>>();
  private readonly fetchToken: () => Promise<string>;
  private readonly createWebSocket: (
    url: string,
    protocols: string[]
  ) => WebSocketLike;
  private readonly attachAudio: (
    stream: MediaStream,
    onChunk: (pcm: ArrayBuffer) => void,
    opts?: { micStream?: MediaStream | null; tabStream?: MediaStream | null }
  ) => Promise<() => Promise<void>>;
  private readonly reconnectBaseMs: number;
  private readonly maxReconnectAttempts: number;

  private ws: WebSocketLike | null = null;
  private detachAudio: (() => Promise<void>) | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private bufferedChunks: ArrayBuffer[] = [];
  private lastAudioSentAt = 0;
  private t0Ms: number | null = null;
  private running = false;
  private reconnecting = false;
  private reconnectAttempt = 0;
  private language = "en";
  private channels: 1 | 2 = 1;

  constructor(deps: DeepgramEngineDeps = {}) {
    this.fetchToken = deps.fetchToken ?? defaultFetchToken;
    this.createWebSocket =
      deps.createWebSocket ??
      ((url, protocols) => new WebSocket(url, protocols) as WebSocketLike);
    this.attachAudio = deps.attachAudio ?? defaultAttachAudio;
    this.reconnectBaseMs = deps.reconnectBaseMs ?? 500;
    this.maxReconnectAttempts = deps.maxReconnectAttempts ?? 3;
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
    stream: MediaStream,
    opts: EngineStartOptions
  ): Promise<void> {
    this.language = opts.language || "en";
    const hasStereo =
      Boolean(opts.micStream?.getAudioTracks().length) &&
      Boolean(opts.tabStream?.getAudioTracks().length);
    this.channels = hasStereo ? 2 : 1;
    this.running = true;
    this.reconnecting = false;
    this.reconnectAttempt = 0;
    this.bufferedChunks = [];
    this.t0Ms = null;

    this.emitStatus("connecting");

    await this.openSocket(false);

    if (
      hasStereo ||
      (typeof stream?.getAudioTracks === "function" &&
        stream.getAudioTracks().length > 0)
    ) {
      this.detachAudio = await this.attachAudio(
        stream,
        (pcm) => {
          this.handleAudioChunk(pcm);
        },
        { micStream: opts.micStream, tabStream: opts.tabStream }
      );
    }

    this.keepAliveTimer = setInterval(() => {
      if (!this.running || !this.ws || this.ws.readyState !== WS_OPEN) return;
      if (Date.now() - this.lastAudioSentAt >= KEEPALIVE_INTERVAL_MS - 1_000) {
        this.ws.send(JSON.stringify({ type: "KeepAlive" }));
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.reconnecting = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.detachAudio) {
      await this.detachAudio();
      this.detachAudio = null;
    }
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      if (socket.readyState === WS_OPEN) {
        try {
          socket.send(JSON.stringify({ type: "CloseStream" }));
        } catch {
          // Ignore send errors on closing socket.
        }
      }
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      socket.close(1000, "stopped");
    }

    this.emitStatus("stopped");
  }

  /**
   * Feeds a PCM chunk into the engine (used internally by the AudioWorklet and in tests).
   */
  handleAudioChunk(pcm: ArrayBuffer): void {
    if (!this.running) return;

    this.bufferedChunks.push(pcm);
    if (this.bufferedChunks.length > MAX_BUFFERED_CHUNKS) {
      this.bufferedChunks.shift();
    }

    if (this.ws && this.ws.readyState === WS_OPEN) {
      if (this.t0Ms === null) {
        this.t0Ms = Date.now();
        this.emit("t0", this.t0Ms);
      }
      this.ws.send(pcm);
      this.lastAudioSentAt = Date.now();
    }
  }

  private async openSocket(resendBuffered: boolean): Promise<void> {
    const token = await this.fetchToken();
    const url = buildDeepgramUrl(this.language, this.channels);

    await new Promise<void>((resolve, reject) => {
      const socket = this.createWebSocket(url, ["bearer", token]);
      this.ws = socket;
      let settled = false;

      socket.onopen = () => {
        if (!this.running) {
          socket.close(1000, "stopped");
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        this.reconnecting = false;
        this.reconnectAttempt = 0;
        this.emitStatus("connected");

        if (resendBuffered && this.bufferedChunks.length > 0) {
          for (const chunk of this.bufferedChunks) {
            socket.send(chunk);
          }
          this.lastAudioSentAt = Date.now();
        }

        if (!settled) {
          settled = true;
          resolve();
        }
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const msg = JSON.parse(event.data) as DeepgramResultsMessage;
          if (msg.type && msg.type !== "Results") return;
          const isStereo = this.channels === 2;
          const lines = groupDeepgramWordsToLines(msg, isStereo);
          for (const line of lines) {
            this.emit(line.isFinal ? "final" : "partial", line);
          }
          if (msg.is_final) {
            const wordTimings = extractDeepgramWordTimings(msg, isStereo);
            if (wordTimings.length > 0) {
              this.emit("words", wordTimings);
            }
          }
        } catch {
          // Ignore malformed non-JSON frames.
        }
      };

      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("WebSocket connection error."));
        }
      };

      socket.onclose = () => {
        if (!settled) {
          settled = true;
          reject(new Error("WebSocket closed before opening."));
          return;
        }
        if (this.running && !this.reconnecting) {
          this.scheduleReconnect();
        }
      };
    });
  }

  private scheduleReconnect(): void {
    if (!this.running) return;
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this.emitStatus("error");
      this.emit("error", new Error("Lost connection to Deepgram."));
      return;
    }

    this.reconnecting = true;
    this.emitStatus("reconnecting");

    const delayMs = this.reconnectBaseMs * 2 ** this.reconnectAttempt;
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      if (!this.running) return;
      void this.openSocket(true).catch(() => {
        this.reconnecting = false;
        this.scheduleReconnect();
      });
    }, delayMs);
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
