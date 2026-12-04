"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import expectedFixture from "../../../../../fixtures/expected.json";
import notesFixture from "../../../../../fixtures/notes.json";
import {
  captureMic,
  captureTab,
  stopMediaStream,
} from "@/audio/capture";
import { DeepgramEngine } from "@/engines/deepgram";
import { MockEngine } from "@/engines/mock";
import type { EngineStatus, Line, TranscriptionEngine } from "@/engines/types";
import {
  collectSpokenNames,
  computeLagMs,
  formatTimestampMs,
  getSpeakerBadgeClassForLabel,
  getSpeakerLabel,
  mergeFinalLine,
  type NotesPayload,
} from "./transcript-state";
import {
  appendSpeakerTimeline,
  applyAutoSpeakerName,
  parseBridgePingMessage,
  parseParticipantsBridgeMessage,
  parseSpeakerBridgeMessage,
  resolveLineSpeakerFromTimeline,
  type SpeakerTimelineEntry,
} from "./speaker-bridge";
import { SpeakerEventLogger } from "@/lib/speakerEvents";
import {
  assign as assignSpeakers,
  buildTranscript,
  type WordTiming,
} from "@/lib/speakerMapper";

interface RecordClientProps {
  sttProvider: string;
  maxRecordingMinutes: number;
  enableSpeakerMapping?: boolean;
}

function isChromiumDesktop(): boolean {
  if (typeof navigator === "undefined") return true;
  const ua = navigator.userAgent;
  const isChromium = /Chrome|Edg/.test(ua);
  const isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  return isChromium && !isMobile;
}

export default function RecordClient({
  sttProvider,
  maxRecordingMinutes,
  enableSpeakerMapping = false,
}: RecordClientProps) {
  const [micEnabled, setMicEnabled] = useState(true);
  const [tabEnabled, setTabEnabled] = useState(false);
  const [language, setLanguage] = useState("en");
  const [isRecording, setIsRecording] = useState(false);
  const [status, setStatus] = useState<EngineStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [partialLine, setPartialLine] = useState<Line | null>(null);
  const [highlights, setHighlights] = useState<Array<{ ms: number; note?: string }>>([]);
  const [lagMs, setLagMs] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const [yourName, setYourName] = useState("");
  const [bridgeSpeaker, setBridgeSpeaker] = useState<string | null>(null);
  const [extensionPlatform, setExtensionPlatform] = useState<string | null>(
    null
  );
  const [callParticipants, setCallParticipants] = useState<string[]>([]);
  const [notes, setNotes] = useState<NotesPayload | null>(null);
  const [shareId, setShareId] = useState<string | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [tabAudioSupported, setTabAudioSupported] = useState(true);

  const engineRef = useRef<TranscriptionEngine | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const linesRef = useRef<Line[]>([]);
  const speakerNamesRef = useRef<Record<string, string>>({});
  const manualSpeakersRef = useRef<Set<string>>(new Set());
  const activeSpeakerIdRef = useRef<number | null>(null);
  const lastBridgeEventRef = useRef<{ name: string; ts: number } | null>(null);
  const timelineRef = useRef<SpeakerTimelineEntry[]>([]);
  const wordsRef = useRef<WordTiming[]>([]);
  const speakerLoggerRef = useRef<SpeakerEventLogger>(new SpeakerEventLogger());
  const acceptedMappingRef = useRef<Record<number, string>>({});
  const isRecordingRef = useRef<boolean>(false);
  const isStereoRef = useRef<boolean>(false);
  const yourNameRef = useRef<string>("");
  const highlightsRef = useRef<Array<{ ms: number; note?: string }>>([]);
  const languageRef = useRef<string>("en");
  const elapsedMsRef = useRef<number>(0);
  const sessionStartRef = useRef<number>(0);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    speakerNamesRef.current = speakerNames;
  }, [speakerNames]);

  useEffect(() => {
    highlightsRef.current = highlights;
  }, [highlights]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    elapsedMsRef.current = elapsedMs;
  }, [elapsedMs]);

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    setTabAudioSupported(isChromiumDesktop());
    try {
      const savedName = window.localStorage.getItem("meetnotes_your_name");
      if (savedName) {
        setYourName(savedName);
        yourNameRef.current = savedName;
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    yourNameRef.current = yourName;
  }, [yourName]);

  // Always listen for Chrome extension speaker/participant/ping messages on /record.
  useEffect(() => {
    let lastPingSeenAt = 0;

    const handleBridgeMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;

      const pingMsg = parseBridgePingMessage(event.data);
      if (pingMsg) {
        lastPingSeenAt = Date.now();
        setExtensionPlatform(pingMsg.platform);
        return;
      }

      if (
        typeof event.data === "object" &&
        event.data !== null &&
        (event.data as Record<string, unknown>).source === "meetnotes-extension" &&
        (event.data as Record<string, unknown>).type === "MEETNOTES_SELF"
      ) {
        const selfName = String(
          (event.data as Record<string, unknown>).name ?? ""
        ).trim();
        if (selfName && !yourNameRef.current.trim()) {
          setYourName(selfName);
          yourNameRef.current = selfName;
          try {
            window.localStorage.setItem("meetnotes_your_name", selfName);
          } catch {
            // Ignore storage errors.
          }
        }
        return;
      }

      const participantsMsg = parseParticipantsBridgeMessage(event.data);
      if (participantsMsg) {
        lastPingSeenAt = Date.now();
        setCallParticipants(participantsMsg.names);
        return;
      }

      const parsed = parseSpeakerBridgeMessage(event.data);
      if (!parsed) return;
      lastPingSeenAt = Date.now();
      lastBridgeEventRef.current = { name: parsed.name, ts: Date.now() };
      setBridgeSpeaker(parsed.name);

      if (isRecordingRef.current) {
        const relMs = Math.max(0, parsed.ts - sessionStartRef.current);
        timelineRef.current = appendSpeakerTimeline(
          timelineRef.current,
          relMs,
          parsed.name
        );
        if (enableSpeakerMapping) {
          speakerLoggerRef.current.record(parsed.name, parsed.ts);
        }
      }

      if (activeSpeakerIdRef.current !== null) {
        const speakerId = activeSpeakerIdRef.current;
        if (isStereoRef.current && speakerId === 0) {
          return;
        }
        setSpeakerNames((prev) =>
          applyAutoSpeakerName(
            prev,
            manualSpeakersRef.current,
            speakerId,
            parsed.name
          )
        );
      }
    };

    const staleTimer = setInterval(() => {
      if (lastPingSeenAt > 0 && Date.now() - lastPingSeenAt > 8_000) {
        setExtensionPlatform(null);
      }
    }, 3_000);

    window.addEventListener("message", handleBridgeMessage);
    return () => {
      clearInterval(staleTimer);
      window.removeEventListener("message", handleBridgeMessage);
    };
  }, [enableSpeakerMapping]);

  const summarizeShareId = useCallback(async (targetShareId: string) => {
    setIsSummarizing(true);
    setErrorMessage(null);
    try {
      const sumRes = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shareId: targetShareId }),
      });
      const sumJson = (await sumRes.json()) as NotesPayload & {
        message?: string;
      };
      if (!sumRes.ok) {
        throw new Error(sumJson.message ?? "Failed to generate notes.");
      }

      setNotes(sumJson);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not generate meeting notes."
      );
    } finally {
      setIsSummarizing(false);
    }
  }, []);

  const stopRecording = useCallback(async () => {
    const engine = engineRef.current;
    engineRef.current = null;
    setIsRecording(false);
    setPartialLine(null);

    if (engine) {
      try {
        await engine.stop();
      } catch {
        setStatus("error");
        setErrorMessage("Failed to stop transcription engine cleanly.");
      }
    } else {
      setStatus("stopped");
    }

    for (const stream of streamsRef.current) {
      stopMediaStream(stream);
    }
    streamsRef.current = [];

    let finalLines = linesRef.current;
    if (finalLines.length === 0) return;

    if (
      enableSpeakerMapping &&
      wordsRef.current.length > 0 &&
      speakerLoggerRef.current.getEvents().length > 0
    ) {
      try {
        const fullResult = assignSpeakers(
          wordsRef.current,
          speakerLoggerRef.current.getEvents()
        );
        finalLines = buildTranscript(finalLines, fullResult.mapping);
        setLines(finalLines);
      } catch {
        // Fallback to existing transcript on mapper error.
      }
    }

    setIsSummarizing(true);
    setCopiedLink(false);
    try {
      const saveRes = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          durationMs: elapsedMsRef.current,
          language: languageRef.current,
          transcript: finalLines,
          speakers: speakerNamesRef.current,
          highlights: highlightsRef.current,
          ...(enableSpeakerMapping
            ? { speakerEvents: speakerLoggerRef.current.getEvents() }
            : {}),
        }),
      });
      const saveJson = (await saveRes.json()) as {
        shareId?: string;
        message?: string;
      };
      if (!saveRes.ok || !saveJson.shareId) {
        throw new Error(saveJson.message ?? "Failed to save meeting.");
      }

      setShareId(saveJson.shareId);
      await summarizeShareId(saveJson.shareId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not generate meeting notes."
      );
      setIsSummarizing(false);
    }
  }, [enableSpeakerMapping, summarizeShareId]);

  const addHighlight = useCallback(() => {
    if (!isRecording) return;
    const latest = linesRef.current[linesRef.current.length - 1];
    setHighlights((prev) => [
      ...prev,
      {
        ms: Math.max(0, elapsedMsRef.current),
        note: latest?.text.slice(0, 120),
      },
    ]);
  }, [isRecording]);

  // Auto-stop after maxRecordingMinutes, H-key highlight, and cleanup on tab close.
  useEffect(() => {
    if (!isRecording) return;

    const maxMs = Math.max(1, maxRecordingMinutes) * 60_000;
    const autoStopTimer = setTimeout(() => {
      void stopRecording();
    }, maxMs);

    const elapsedInterval = setInterval(() => {
      setElapsedMs(Date.now() - sessionStartRef.current);
    }, 500);

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
      ) {
        return;
      }
      if (e.key === "h" || e.key === "H") {
        addHighlight();
      }
    };

    const handleBeforeUnload = () => {
      void engineRef.current?.stop();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      clearTimeout(autoStopTimer);
      clearInterval(elapsedInterval);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isRecording, maxRecordingMinutes, stopRecording, addHighlight]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lines, partialLine]);

  const startRecording = async () => {
    if (!micEnabled && !tabEnabled) {
      setErrorMessage("Enable Microphone or Shared Tab before recording.");
      return;
    }

    setErrorMessage(null);
    setNotes(null);
    setShareId(null);
    setCopiedLink(false);
    setWebhookStatus(null);
    setBridgeSpeaker(null);
    manualSpeakersRef.current.clear();
    activeSpeakerIdRef.current = null;
    lastBridgeEventRef.current = null;
    timelineRef.current = [];
    wordsRef.current = [];
    acceptedMappingRef.current = {};
    speakerLoggerRef.current.reset();
    setHighlights([]);
    setLines([]);
    setPartialLine(null);
    setLagMs(null);
    setElapsedMs(0);

    const engine: TranscriptionEngine =
      sttProvider === "deepgram" ? new DeepgramEngine() : new MockEngine();
    engineRef.current = engine;
    sessionStartRef.current = Date.now();
    setIsRecording(true);
    setStatus("connecting");

    engine.on("status", (next) => {
      const nextStatus = next as EngineStatus;
      setStatus(nextStatus);
      if (nextStatus === "connected") {
        sessionStartRef.current = Date.now();
      }
    });

    engine.on("error", (err) => {
      const msg =
        err instanceof Error ? err.message : "Transcription stream error.";
      setErrorMessage(msg);
      setStatus("error");
    });

    engine.on("t0", (t0Ms) => {
      if (typeof t0Ms === "number") {
        speakerLoggerRef.current.setT0(t0Ms);
      }
    });

    engine.on("words", (batch) => {
      if (!enableSpeakerMapping || !Array.isArray(batch)) return;
      const incoming = batch as WordTiming[];
      wordsRef.current = [...wordsRef.current, ...incoming];
      const events = speakerLoggerRef.current.getEvents();
      if (events.length === 0) return;

      const latestEnd =
        wordsRef.current[wordsRef.current.length - 1]?.end ?? 0;
      const rollingWords = wordsRef.current.filter(
        (w) => w.end >= latestEnd - 30
      );
      try {
        const result = assignSpeakers(rollingWords, events);
        if (Object.keys(result.mapping).length > 0) {
          acceptedMappingRef.current = {
            ...acceptedMappingRef.current,
            ...result.mapping,
          };
          setLines((prev) =>
            buildTranscript(prev, acceptedMappingRef.current)
          );
        }
      } catch {
        // Keep existing fallback on rolling error.
      }
    });

    const applySpeakerAttribution = (rawLine: Line): Line => {
      if (isStereoRef.current && rawLine.speaker === 0) {
        const localName = yourNameRef.current.trim() || "You";
        return { ...rawLine, speakerName: localName };
      }
      if (enableSpeakerMapping) {
        const accepted = acceptedMappingRef.current[rawLine.speaker];
        if (accepted) {
          return { ...rawLine, speakerName: accepted };
        }
      }
      const timelineName = resolveLineSpeakerFromTimeline(
        rawLine.startMs,
        rawLine.endMs,
        timelineRef.current
      );
      return timelineName ? { ...rawLine, speakerName: timelineName } : rawLine;
    };

    engine.on("partial", (payload) => {
      const line = applySpeakerAttribution(payload as Line);
      activeSpeakerIdRef.current = line.speaker;
      const recentBridge = lastBridgeEventRef.current;
      if (
        recentBridge &&
        Date.now() - recentBridge.ts < 3_000 &&
        !(isStereoRef.current && line.speaker === 0)
      ) {
        setSpeakerNames((prev) =>
          applyAutoSpeakerName(
            prev,
            manualSpeakersRef.current,
            line.speaker,
            recentBridge.name
          )
        );
      }
      setPartialLine(line);
      setLagMs(
        computeLagMs(Date.now(), sessionStartRef.current, line.endMs)
      );
    });

    engine.on("final", (payload) => {
      const line = applySpeakerAttribution(payload as Line);
      activeSpeakerIdRef.current = line.speaker;
      const recentBridge = lastBridgeEventRef.current;
      if (
        recentBridge &&
        Date.now() - recentBridge.ts < 3_000 &&
        !(isStereoRef.current && line.speaker === 0)
      ) {
        setSpeakerNames((prev) =>
          applyAutoSpeakerName(
            prev,
            manualSpeakersRef.current,
            line.speaker,
            recentBridge.name
          )
        );
      }
      setLines((prev) => mergeFinalLine(prev, line));
      setPartialLine((prev) => (prev?.id === line.id ? null : prev));
      setLagMs(
        computeLagMs(Date.now(), sessionStartRef.current, line.endMs)
      );
    });

    try {
      let streamForEngine = {} as MediaStream;
      let micStream: MediaStream | null = null;
      let tabStream: MediaStream | null = null;

      if (sttProvider === "deepgram") {
        const capturedStreams: MediaStream[] = [];
        const tracks: MediaStreamTrack[] = [];

        if (micEnabled) {
          micStream = await captureMic();
          capturedStreams.push(micStream);
          tracks.push(...micStream.getAudioTracks());
        }

        if (tabEnabled && tabAudioSupported) {
          const tabResult = await captureTab();
          capturedStreams.push(tabResult.stream);
          if (!tabResult.hasAudio && tabResult.warning) {
            setErrorMessage(tabResult.warning);
          } else {
            tabStream = tabResult.stream;
          }
          tracks.push(...tabResult.stream.getAudioTracks());
        }

        streamsRef.current = capturedStreams;
        if (tracks.length === 0) {
          throw new Error(
            "No audio tracks captured. Allow Mic or tick Share tab audio."
          );
        }
        streamForEngine = new MediaStream(tracks);
        isStereoRef.current = Boolean(
          micStream?.getAudioTracks().length &&
            tabStream?.getAudioTracks().length
        );
        if (isStereoRef.current && yourNameRef.current.trim()) {
          const localName = yourNameRef.current.trim();
          manualSpeakersRef.current.add("0");
          setSpeakerNames((prev) => ({ ...prev, "0": localName }));
        }
      } else {
        isStereoRef.current = false;
      }

      await engine.start(streamForEngine, { language, micStream, tabStream });
    } catch (err) {
      for (const stream of streamsRef.current) {
        stopMediaStream(stream);
      }
      streamsRef.current = [];
      const msg =
        err instanceof Error ? err.message : "Could not start recording.";
      setErrorMessage(msg);
      setIsRecording(false);
      setStatus("error");
    }
  };

  // Hidden stage-demo fail-safe: triple-click header to load saved fixtures.
  const handleLogoClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail < 3) return;
    void stopRecording();
    setErrorMessage(null);
    setLines(expectedFixture as Line[]);
    setNotes(notesFixture as NotesPayload);
    setStatus("stopped");
    setLagMs(180);
  };

  const spokenNames = useMemo(() => collectSpokenNames(lines), [lines]);

  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleLogoClick}
            className="text-left text-xl font-bold tracking-tight text-white select-none"
            title="MeetNotes"
          >
            MeetNotes
          </button>
          <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-300">
            {sttProvider === "mock" ? "Mock Mode" : "Deepgram Live"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              extensionPlatform
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-slate-800 bg-slate-900 text-slate-500"
            }`}
          >
            {extensionPlatform
              ? `Extension: ${extensionPlatform}`
              : "Extension: off"}
          </span>
          <Link
            href="/"
            className="text-xs text-slate-400 underline-offset-4 hover:text-slate-200 hover:underline"
          >
            Home
          </Link>
        </div>

        <div className="flex items-center gap-3">
          {isRecording && (
            <span
              data-testid="rec-indicator"
              className="inline-flex items-center gap-2 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-300"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
              REC {formatTimestampMs(elapsedMs)}
            </span>
          )}

          <span
            data-testid="lag-badge"
            className={`rounded-full border px-3 py-1 text-xs font-medium ${
              lagMs === null
                ? "border-slate-700 bg-slate-900 text-slate-400"
                : lagMs < 2000
                  ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/15 text-amber-300"
            }`}
          >
            {lagMs === null ? "Lag: --" : `Lag: ${lagMs} ms`}
          </span>

          <span
            data-testid="status-badge"
            className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium capitalize text-slate-300"
          >
            {status}
          </span>
        </div>
      </header>

      {/* Consent Notice */}
      <div
        role="note"
        className="rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3 text-sm text-slate-300"
      >
        <strong className="font-semibold text-slate-100">
          Consent notice:
        </strong>{" "}
        Let everyone on the call know before recording. Auto-stops after{" "}
        {maxRecordingMinutes} minutes or on tab close.
      </div>

      {!tabAudioSupported && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200">
          Tab audio capture is only supported on desktop Chrome and Edge.
          Continuing with microphone only.
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
        >
          <span>{errorMessage}</span>
          <div className="ml-4 flex items-center gap-3">
            {shareId && !notes && !isSummarizing && (
              <button
                type="button"
                onClick={() => void summarizeShareId(shareId)}
                className="rounded border border-rose-300/40 px-2.5 py-1 text-xs font-semibold hover:bg-rose-500/20"
              >
                Retry Notes
              </button>
            )}
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isRecording}
            onClick={() => setMicEnabled((v) => !v)}
            aria-pressed={micEnabled}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
              micEnabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                : "border-slate-700 bg-slate-950 text-slate-400"
            }`}
          >
            Mic: {micEnabled ? "On" : "Off"}
          </button>

          <button
            type="button"
            disabled={isRecording || !tabAudioSupported}
            onClick={() => setTabEnabled((v) => !v)}
            aria-pressed={tabEnabled}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
              tabEnabled
                ? "border-sky-500/40 bg-sky-500/15 text-sky-200"
                : "border-slate-700 bg-slate-950 text-slate-400"
            }`}
          >
            Tab Audio: {tabEnabled ? "On" : "Off"}
          </button>

          <select
            id="recording-language"
            name="language"
            aria-label="Transcription language"
            disabled={isRecording}
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="en">English (en)</option>
            <option value="es">Spanish (es)</option>
            <option value="fr">French (fr)</option>
            <option value="de">German (de)</option>
            <option value="hi">Hindi (hi)</option>
            <option value="ja">Japanese (ja)</option>
          </select>

          <input
            id="your-name"
            name="yourName"
            type="text"
            disabled={isRecording}
            value={yourName}
            onChange={(e) => {
              const val = e.target.value;
              setYourName(val);
              try {
                window.localStorage.setItem("meetnotes_your_name", val);
              } catch {
                // Ignore storage errors.
              }
            }}
            placeholder="Your name (Mic)"
            className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>

        <div className="flex items-center gap-3">
          {isRecording && (
            <button
              type="button"
              onClick={addHighlight}
              className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2.5 text-sm font-medium text-amber-200 transition hover:bg-amber-500/25"
            >
              Highlight (H){highlights.length > 0 ? ` · ${highlights.length}` : ""}
            </button>
          )}
          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              Start Recording
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="rounded-lg bg-rose-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-400"
            >
              Stop Recording
            </button>
          )}
        </div>
      </section>

      {/* Spoken Participants Bar (grows dynamically as participants speak) */}
      {(spokenNames.length > 0 || bridgeSpeaker || callParticipants.length > 0) && (
        <section className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Speakers ({spokenNames.length})
          </span>
          {spokenNames.map((name) => (
            <span
              key={name}
              className={`rounded-md border px-2.5 py-0.5 text-xs font-medium ${getSpeakerBadgeClassForLabel(name)}`}
            >
              {name}
            </span>
          ))}
          {bridgeSpeaker && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs text-emerald-300">
              Active: {bridgeSpeaker}
            </span>
          )}
          {callParticipants.length > 0 && (
            <span className="text-xs text-slate-400">
              In call: {callParticipants.join(", ")}
            </span>
          )}
        </section>
      )}

      {/* Live Transcript */}
      <section className="flex-1 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Live Transcript
          </h2>
          <span className="text-xs text-slate-500">{lines.length} lines</span>
        </div>

        {status === "connecting" && lines.length === 0 && !partialLine ? (
          <p className="py-12 text-center text-sm text-slate-400">
            Connecting to transcription stream...
          </p>
        ) : lines.length === 0 && !partialLine ? (
          <p className="py-12 text-center text-sm text-slate-500">
            Press Start Recording to begin live transcription.
          </p>
        ) : (
          <ul className="space-y-3">
            {lines.map((line) => {
              const displayName =
                line.speakerName?.trim() ||
                getSpeakerLabel(line.speaker, speakerNames);
              return (
                <li
                  key={line.id}
                  className="flex items-start gap-3 rounded-lg border border-slate-800/80 bg-slate-950/70 p-3"
                >
                  <span className="mt-0.5 shrink-0 font-mono text-xs text-slate-500">
                    {formatTimestampMs(line.startMs)}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${getSpeakerBadgeClassForLabel(displayName, line.speaker)}`}
                  >
                    {displayName}
                  </span>
                  <p className="text-sm leading-relaxed text-slate-100">
                    {line.text}
                  </p>
                </li>
              );
            })}

            {partialLine && (() => {
              const partialName =
                partialLine.speakerName?.trim() ||
                getSpeakerLabel(partialLine.speaker, speakerNames);
              return (
                <li className="flex items-start gap-3 rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-3 opacity-75">
                  <span className="mt-0.5 shrink-0 font-mono text-xs text-slate-500">
                    {formatTimestampMs(partialLine.startMs)}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${getSpeakerBadgeClassForLabel(partialName, partialLine.speaker)}`}
                  >
                    {partialName}
                  </span>
                  <p className="text-sm italic leading-relaxed text-slate-400">
                    {partialLine.text}
                  </p>
                </li>
              );
            })()}
          </ul>
        )}
        <div ref={transcriptEndRef} />
      </section>

      {/* Fallback / Notes Preview */}
      {isSummarizing && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-sm text-slate-300">
          Generating meeting notes...
        </section>
      )}

      {notes && (
        <section className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-emerald-300">
              Meeting Notes
            </h2>
            {shareId && (
              <div className="flex items-center gap-2">
                <Link
                  href={`/notes/${shareId}`}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                >
                  Open Share Link
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/notes/${shareId}`;
                    void navigator.clipboard?.writeText(url);
                    setCopiedLink(true);
                  }}
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  {copiedLink ? "Copied!" : "Copy Link"}
                </button>
              </div>
            )}
          </div>
          <p className="mt-2 text-sm text-slate-200">{notes.summary}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Decisions
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-200">
                {notes.decisions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Action Items
              </h3>
              <ul className="mt-2 space-y-1.5 text-sm text-slate-200">
                {notes.action_items.map((item, idx) => (
                  <li key={idx}>
                    {item.task}
                    {item.owner ? ` — ${item.owner}` : ""}
                    {item.due ? ` (${item.due})` : ""}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {shareId && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!webhookUrl.trim()) return;
                setWebhookStatus("Sending...");
                try {
                  const res = await fetch("/api/webhook", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ shareId, url: webhookUrl.trim() }),
                  });
                  const body = (await res.json()) as {
                    ok?: boolean;
                    message?: string;
                  };
                  if (!res.ok) {
                    throw new Error(body.message ?? "Webhook failed.");
                  }
                  setWebhookStatus("Sent action items!");
                } catch (err) {
                  setWebhookStatus(
                    err instanceof Error ? err.message : "Webhook failed."
                  );
                }
              }}
              className="mt-5 flex flex-wrap items-center gap-2 border-t border-emerald-500/20 pt-4"
            >
              <input
                id="webhook-url"
                name="webhookUrl"
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.example.com/jira"
                className="min-w-60 flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="submit"
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                Send to Webhook
              </button>
              {webhookStatus && (
                <span className="text-xs text-emerald-300">
                  {webhookStatus}
                </span>
              )}
            </form>
          )}
        </section>
      )}
    </div>
  );
}
