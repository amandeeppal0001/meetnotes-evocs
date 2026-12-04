import munkres from "munkres-js";
import type { Line } from "@/engines/types";

export interface WordTiming {
  speaker: number;
  start: number;
  end: number;
}

export interface SpeakerEvent {
  participantId: string;
  name: string;
  tStart: number;
  tEnd: number;
}

export type ScoreMatrix = Record<number, Record<string, number>>;

export interface SpeakerAssignDetail {
  participantId: string | null;
  name: string | null;
  confidence: number;
  scoredSeconds: number;
  margin: number;
  accepted: boolean;
}

export interface AssignResult {
  lagSec: number;
  mapping: Record<number, string>;
  details: Record<number, SpeakerAssignDetail>;
}

const LAG_STEPS_TENTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const DEFAULT_MERGE_GAP_SEC = 0.3;
const MIN_CONFIDENCE = 0.7;
const MIN_SCORED_SECONDS = 5;
const MIN_MARGIN = 0.2;

/**
 * Merges consecutive or overlapping events for the same participantId when gap < 0.3 s.
 */
export function mergeSpeakerEvents(
  events: SpeakerEvent[],
  maxGapSec: number = DEFAULT_MERGE_GAP_SEC
): SpeakerEvent[] {
  if (events.length === 0) return [];

  const byParticipant = new Map<string, SpeakerEvent[]>();
  for (const ev of events) {
    if (!ev.participantId || !ev.name.trim() || ev.tEnd <= ev.tStart) continue;
    const list = byParticipant.get(ev.participantId) ?? [];
    list.push({ ...ev, name: ev.name.trim() });
    byParticipant.set(ev.participantId, list);
  }

  const merged: SpeakerEvent[] = [];
  for (const list of byParticipant.values()) {
    list.sort((a, b) => a.tStart - b.tStart);
    let current = { ...list[0]! };
    for (let i = 1; i < list.length; i += 1) {
      const next = list[i]!;
      if (next.tStart - current.tEnd < maxGapSec) {
        current = {
          ...current,
          tEnd: Math.max(current.tEnd, next.tEnd),
          name: next.name || current.name,
        };
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);
  }

  merged.sort((a, b) => a.tStart - b.tStart);
  return merged;
}

/**
 * Computes overlap scores score[speaker][participantId] for a given lag (seconds).
 * Skips any word where 2+ participants are active simultaneously.
 */
export function computeScores(
  words: WordTiming[],
  events: SpeakerEvent[],
  lagSec = 0
): {
  scores: ScoreMatrix;
  totalOverlap: number;
  participantNames: Record<string, string>;
} {
  const merged = mergeSpeakerEvents(events);
  const scores: ScoreMatrix = {};
  const participantNames: Record<string, string> = {};
  let totalOverlap = 0;

  for (const ev of merged) {
    participantNames[ev.participantId] = ev.name;
  }

  for (const word of words) {
    if (word.end <= word.start) continue;

    if (!scores[word.speaker]) {
      scores[word.speaker] = {};
    }

    const overlapsByParticipant = new Map<string, number>();
    for (const ev of merged) {
      const shiftedStart = ev.tStart + lagSec;
      const shiftedEnd = ev.tEnd + lagSec;
      const overlap = Math.max(
        0,
        Math.min(word.end, shiftedEnd) - Math.max(word.start, shiftedStart)
      );
      if (overlap > 0) {
        overlapsByParticipant.set(
          ev.participantId,
          (overlapsByParticipant.get(ev.participantId) ?? 0) + overlap
        );
      }
    }

    // Skip words where 2+ participants are active at once.
    if (overlapsByParticipant.size !== 1) {
      continue;
    }

    const [participantId, overlap] = overlapsByParticipant
      .entries()
      .next().value as [string, number];
    const speakerRow = scores[word.speaker]!;
    speakerRow[participantId] = (speakerRow[participantId] ?? 0) + overlap;
    totalOverlap += overlap;
  }

  return { scores, totalOverlap, participantNames };
}

/**
 * Auto-tunes LAG from 0 to 0.8 s in 0.1 s steps, returning the lag with highest total overlap.
 */
export function tuneLag(words: WordTiming[], events: SpeakerEvent[]): number {
  let bestLag = 0;
  let bestOverlap = -1;

  for (const tenth of LAG_STEPS_TENTHS) {
    const lag = tenth / 10;
    const { totalOverlap } = computeScores(words, events, lag);
    if (totalOverlap > bestOverlap) {
      bestOverlap = totalOverlap;
      bestLag = lag;
    }
  }

  return bestLag;
}

/**
 * Assigns Deepgram speaker IDs to participant names using Hungarian (Munkres)
 * assignment, mapping extra split speaker IDs to their best name, and gating
 * acceptance on confidence >= 0.7, scoredSeconds >= 5, and margin >= 0.2.
 */
export function assign(
  words: WordTiming[],
  events: SpeakerEvent[],
  lagSec?: number
): AssignResult {
  const bestLag = lagSec ?? tuneLag(words, events);
  const { scores, participantNames } = computeScores(words, events, bestLag);

  const speakerIds = Object.keys(scores)
    .map(Number)
    .sort((a, b) => a - b);
  const participantIds = Object.keys(participantNames).sort();

  const mapping: Record<number, string> = {};
  const details: Record<number, SpeakerAssignDetail> = {};

  if (speakerIds.length === 0 || participantIds.length === 0) {
    return { lagSec: bestLag, mapping, details };
  }

  let maxScore = 0;
  for (const s of speakerIds) {
    for (const p of participantIds) {
      const val = scores[s]?.[p] ?? 0;
      if (val > maxScore) maxScore = val;
    }
  }

  const costMatrix: number[][] = speakerIds.map((s) =>
    participantIds.map((p) => maxScore - (scores[s]?.[p] ?? 0))
  );

  const pairs = munkres(costMatrix);
  const assignedPidBySpeaker = new Map<number, string>();
  for (const [rowIdx, colIdx] of pairs) {
    const s = speakerIds[rowIdx];
    const p = participantIds[colIdx];
    if (s !== undefined && p !== undefined) {
      assignedPidBySpeaker.set(s, p);
    }
  }

  // If speaker IDs > participants, map extra split speakers to their best-scoring participant.
  for (const s of speakerIds) {
    if (assignedPidBySpeaker.has(s)) continue;
    let bestPid: string | null = null;
    let bestVal = -1;
    for (const p of participantIds) {
      const val = scores[s]?.[p] ?? 0;
      if (val > bestVal) {
        bestVal = val;
        bestPid = p;
      }
    }
    if (bestPid && bestVal > 0) {
      assignedPidBySpeaker.set(s, bestPid);
    }
  }

  for (const s of speakerIds) {
    const row = scores[s] ?? {};
    const allScores = Object.values(row);
    const total = allScores.reduce((acc, v) => acc + v, 0);
    const assignedPid = assignedPidBySpeaker.get(s) ?? null;
    const top1 = assignedPid ? (row[assignedPid] ?? 0) : 0;

    let top2 = 0;
    for (const p of participantIds) {
      if (p === assignedPid) continue;
      const val = row[p] ?? 0;
      if (val > top2) top2 = val;
    }

    const confidence = total > 0 ? top1 / total : 0;
    const scoredSeconds = total;
    const margin = total > 0 ? (top1 - top2) / total : 0;
    const accepted =
      Boolean(assignedPid) &&
      confidence >= MIN_CONFIDENCE &&
      scoredSeconds >= MIN_SCORED_SECONDS &&
      margin >= MIN_MARGIN;

    const name = assignedPid ? (participantNames[assignedPid] ?? null) : null;
    details[s] = {
      participantId: assignedPid,
      name,
      confidence,
      scoredSeconds,
      margin,
      accepted,
    };

    if (accepted && name) {
      mapping[s] = name;
    }
  }

  return { lagSec: bestLag, mapping, details };
}

/**
 * Applies an accepted speakerId -> name mapping onto transcript lines,
 * falling back to "Speaker N" (no speakerName) when unmapped.
 */
export function buildTranscript(
  lines: Line[],
  mapping: Record<number, string>
): Line[] {
  return lines.map((line) => {
    const mapped = mapping[line.speaker]?.trim();
    if (mapped) {
      return { ...line, speakerName: mapped };
    }
    const copy = { ...line };
    delete copy.speakerName;
    return copy;
  });
}
