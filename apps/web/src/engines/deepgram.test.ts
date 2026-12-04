import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDeepgramUrl,
  DeepgramEngine,
  groupDeepgramWordsToLines,
  type WebSocketLike,
} from "./deepgram";
import type { EngineStatus, Line } from "./types";

class FakeWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<string | ArrayBuffer> = [];
  closed = false;

  send(data: string | ArrayBuffer): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.closed = true;
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  triggerDrop(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: "network drop" });
  }
}

describe("groupDeepgramWordsToLines", () => {
  it("groups consecutive words by speaker and splits on speaker change", () => {
    const lines = groupDeepgramWordsToLines({
      type: "Results",
      is_final: true,
      channel: {
        alternatives: [
          {
            words: [
              { word: "hello", punctuated_word: "Hello", speaker: 0, start: 0.5, end: 0.9 },
              { word: "team", punctuated_word: "team.", speaker: 0, start: 0.95, end: 1.3 },
              { word: "hi", punctuated_word: "Hi", speaker: 1, start: 1.5, end: 1.8 },
              { word: "there", punctuated_word: "there!", speaker: 1, start: 1.85, end: 2.2 },
            ],
          },
        ],
      },
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      id: "dg-ch0-500-0",
      text: "Hello team.",
      speaker: 0,
      startMs: 500,
      endMs: 1300,
      isFinal: true,
    });
    expect(lines[1]).toEqual({
      id: "dg-ch0-1500-1",
      text: "Hi there!",
      speaker: 1,
      startMs: 1500,
      endMs: 2200,
      isFinal: true,
    });
  });

  it("isolates mic (channel 0) from tab remote speakers (channel 1+) in multichannel mode", () => {
    const stereoUrl = buildDeepgramUrl("en", 2);
    expect(stereoUrl).toContain("channels=2");
    expect(stereoUrl).toContain("multichannel=true");

    const micLines = groupDeepgramWordsToLines(
      {
        type: "Results",
        is_final: true,
        channel_index: [0, 2],
        channel: {
          alternatives: [
            { words: [{ word: "hello", speaker: 0, start: 0.1, end: 0.5 }] },
          ],
        },
      },
      true
    );
    const tabLines = groupDeepgramWordsToLines(
      {
        type: "Results",
        is_final: true,
        channel_index: [1, 2],
        channel: {
          alternatives: [
            { words: [{ word: "hey", speaker: 0, start: 0.6, end: 0.9 }] },
          ],
        },
      },
      true
    );

    expect(micLines[0]?.speaker).toBe(0);
    expect(tabLines[0]?.speaker).toBe(1);
  });

  it("builds Deepgram URL with Nova-3, diarization, and linear16 16kHz mono params", () => {
    const url = buildDeepgramUrl("en");
    expect(url).toContain("model=nova-3");
    expect(url).toContain("diarize=true");
    expect(url).toContain("encoding=linear16");
    expect(url).toContain("sample_rate=16000");
    expect(url).toContain("channels=1");
  });
});

describe("DeepgramEngine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits partial and final lines and resends buffered audio after socket drop", async () => {
    const sockets: FakeWebSocket[] = [];
    const fetchToken = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("tok-1")
      .mockResolvedValueOnce("tok-2");

    const engine = new DeepgramEngine({
      fetchToken,
      reconnectBaseMs: 100,
      maxReconnectAttempts: 2,
      createWebSocket: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        queueMicrotask(() => ws.triggerOpen());
        return ws;
      },
    });

    const statuses: EngineStatus[] = [];
    const partials: Line[] = [];
    const finals: Line[] = [];

    engine.on("status", (s) => statuses.push(s as EngineStatus));
    engine.on("partial", (l) => partials.push(l as Line));
    engine.on("final", (l) => finals.push(l as Line));

    await engine.start({} as MediaStream, { language: "en" });

    const chunk1 = new ArrayBuffer(3200);
    engine.handleAudioChunk(chunk1);
    expect(sockets[0]?.sent).toContain(chunk1);

    sockets[0]?.triggerMessage({
      type: "Results",
      is_final: false,
      channel: {
        alternatives: [
          { words: [{ word: "testing", speaker: 0, start: 0.1, end: 0.4 }] },
        ],
      },
    });
    expect(partials).toHaveLength(1);
    expect(partials[0]?.isFinal).toBe(false);

    // Simulate unexpected drop
    sockets[0]?.triggerDrop();
    expect(statuses).toContain("reconnecting");

    await vi.advanceTimersByTimeAsync(150);

    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    // Buffered chunk1 should be resent on reconnect
    expect(sockets[1]?.sent).toContain(chunk1);

    sockets[1]?.triggerMessage({
      type: "Results",
      is_final: true,
      channel: {
        alternatives: [
          { words: [{ word: "recovered", speaker: 1, start: 1.0, end: 1.5 }] },
        ],
      },
    });
    expect(finals).toHaveLength(1);
    expect(finals[0]?.speaker).toBe(1);

    await engine.stop();
    expect(statuses[statuses.length - 1]).toBe("stopped");
  });
});
