"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { MeetingRecord } from "@/lib/db";
import {
  collectSpeakers,
  formatTimestampMs,
  getSpeakerBadgeClass,
  getSpeakerBadgeClassForLabel,
  getSpeakerLabel,
} from "@/app/record/transcript-state";

interface NotesViewClientProps {
  meeting: MeetingRecord;
}

export default function NotesViewClient({ meeting }: NotesViewClientProps) {
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>(
    () => ({ ...meeting.speakers })
  );
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const speakers = useMemo(
    () => collectSpeakers(meeting.transcript),
    [meeting.transcript]
  );

  const handleJumpToLine = (lineId: string) => {
    setActiveLineId(lineId);
    const el = document.getElementById(`line-${lineId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleJumpToMs = (ms: number) => {
    if (meeting.transcript.length === 0) return;
    let closest = meeting.transcript[0];
    let bestDiff = closest ? Math.abs(closest.startMs - ms) : Infinity;
    for (const line of meeting.transcript) {
      const diff = Math.abs(line.startMs - ms);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = line;
      }
    }
    if (closest) {
      handleJumpToLine(closest.id);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-xl font-bold tracking-tight text-white">
            MeetNotes
          </Link>
          <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-300">
            Read-only
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400">
            {new Date(meeting.created_at).toLocaleString()}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(window.location.href);
              setCopied(true);
            }}
            className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
          >
            {copied ? "Copied!" : "Copy Share Link"}
          </button>
        </div>
      </header>

      {/* Notes Section */}
      {meeting.notes ? (
        <section className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-5">
          <h1 className="text-lg font-semibold text-emerald-300">
            {meeting.title || "Meeting Notes"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-200">
            {meeting.notes.summary}
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Decisions
              </h2>
              {meeting.notes.decisions.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  No decisions recorded.
                </p>
              ) : (
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm text-slate-200">
                  {meeting.notes.decisions.map((decision, idx) => (
                    <li key={idx}>{decision}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Action Items
              </h2>
              {meeting.notes.action_items.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  No action items recorded.
                </p>
              ) : (
                <ul className="mt-2 space-y-2 text-sm text-slate-200">
                  {meeting.notes.action_items.map((item, idx) => (
                    <li
                      key={idx}
                      className="rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                    >
                      <div>{item.task}</div>
                      {(item.owner || item.due) && (
                        <div className="mt-1 text-xs text-slate-400">
                          {item.owner ? `Owner: ${item.owner}` : ""}
                          {item.owner && item.due ? " · " : ""}
                          {item.due ? `Due: ${item.due}` : ""}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-sm text-slate-400">
          Structured notes are not available for this meeting yet.
        </section>
      )}

      {/* Highlights */}
      {meeting.highlights.length > 0 && (
        <section className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-950/15 p-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Highlights
          </span>
          {meeting.highlights.map((hl, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => handleJumpToMs(hl.ms)}
              className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 transition hover:bg-amber-500/20"
            >
              {formatTimestampMs(hl.ms)}
              {hl.note ? ` · ${hl.note.slice(0, 40)}` : ""}
            </button>
          ))}
        </section>
      )}

      {/* Local-only Speaker Mapping */}
      {speakers.length > 0 && (
        <section className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Local Speaker Labels
          </span>
          {speakers.map((speakerId) => (
            <label
              key={speakerId}
              className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs"
            >
              <span
                className={`rounded border px-1.5 py-0.5 font-medium ${getSpeakerBadgeClass(speakerId)}`}
              >
                #{speakerId}
              </span>
              <input
                id={`viewer-speaker-${speakerId}`}
                name={`viewerSpeaker-${speakerId}`}
                type="text"
                value={speakerNames[String(speakerId)] ?? ""}
                placeholder={`Speaker ${speakerId}`}
                onChange={(e) =>
                  setSpeakerNames((prev) => ({
                    ...prev,
                    [String(speakerId)]: e.target.value,
                  }))
                }
                className="w-28 bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </label>
          ))}
        </section>
      )}

      {/* Transcript */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Transcript
          </h2>
          <span className="text-xs text-slate-500">
            {meeting.transcript.length} lines
          </span>
        </div>

        <ul className="space-y-2.5">
          {meeting.transcript.map((line) => {
            const isActive = activeLineId === line.id;
            return (
              <li
                key={line.id}
                id={`line-${line.id}`}
                className={`flex items-start gap-3 rounded-lg border p-3 transition ${
                  isActive
                    ? "border-emerald-500/60 bg-emerald-950/30"
                    : "border-slate-800/80 bg-slate-950/70"
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleJumpToLine(line.id)}
                  className="mt-0.5 shrink-0 font-mono text-xs text-slate-400 underline-offset-2 hover:text-emerald-300 hover:underline"
                  title="Highlight line"
                >
                  {formatTimestampMs(line.startMs)}
                </button>
                <span
                  className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${getSpeakerBadgeClassForLabel(
                    line.speakerName?.trim() ||
                      getSpeakerLabel(line.speaker, speakerNames),
                    line.speaker
                  )}`}
                >
                  {line.speakerName?.trim() ||
                    getSpeakerLabel(line.speaker, speakerNames)}
                </span>
                <p className="text-sm leading-relaxed text-slate-100">
                  {line.text}
                </p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
