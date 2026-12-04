import notesFixture from "../../../../fixtures/notes.json";
import type { Line } from "@/engines/types";
import {
  computeSummarizeCacheKey,
  getCachedNotes,
  setCachedNotes,
} from "./cache";
import { NotesSchema, type Notes } from "./schema";

export const GEMINI_MODEL = "gemini-2.5-flash";

export type LlmErrorCode =
  | "CONFIG_ERROR"
  | "UPSTREAM_ERROR"
  | "INVALID_OUTPUT";

export class LlmError extends Error {
  readonly code: LlmErrorCode;

  constructor(code: LlmErrorCode, message: string) {
    super(message);
    this.name = "LlmError";
    this.code = code;
  }
}

export const SUMMARY_PROMPT = [
  "You are MeetNotes, an assistant that summarizes meeting transcripts.",
  "Return ONLY valid JSON with no markdown or extra commentary matching:",
  '{ "summary": string, "decisions": string[], "action_items": [{ "task": string, "owner": string | null, "due": string | null }] }',
  "Rules:",
  "- Use only facts explicitly stated in the transcript.",
  '- Use the provided speaker names or "Speaker N" for owners (never invent names).',
  "- Never invent due dates; use null if no due date is stated.",
].join("\n");

/**
 * Formats transcript lines with speaker names for the LLM prompt.
 */
export function formatTranscriptForLlm(
  transcript: Line[],
  speakers: Record<string, string> = {}
): string {
  return transcript
    .map((line) => {
      const custom = speakers[String(line.speaker)]?.trim();
      const speakerLabel =
        line.speakerName?.trim() || custom || `Speaker ${line.speaker}`;
      return `${speakerLabel}: ${line.text}`;
    })
    .join("\n");
}

function parseNotesJson(raw: string): Notes | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsedJson: unknown = JSON.parse(cleaned);
    const validated = NotesSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

async function callGemini25(fullPrompt: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new LlmError("CONFIG_ERROR", "GEMINI_API_KEY is not configured.");
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: fullPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!res.ok) {
    throw new LlmError(
      "UPSTREAM_ERROR",
      `Gemini API failed with status ${res.status}.`
    );
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  if (!text) {
    throw new LlmError("INVALID_OUTPUT", "Gemini returned an empty response.");
  }
  return text;
}

export interface SummarizeOptions {
  generateText?: (fullPrompt: string) => Promise<string>;
}

/**
 * Generates structured meeting notes from a transcript using mock mode or Gemini 2.5,
 * with SHA-256 caching and one automatic retry on invalid JSON.
 */
export async function summarizeTranscript(
  transcript: Line[],
  speakers: Record<string, string> = {},
  options: SummarizeOptions = {}
): Promise<Notes> {
  const transcriptText = formatTranscriptForLlm(transcript, speakers);
  const provider = process.env.LLM_PROVIDER ?? "mock";
  const modelId = provider === "mock" ? "mock" : GEMINI_MODEL;

  const cacheKey = computeSummarizeCacheKey(
    transcriptText,
    SUMMARY_PROMPT,
    modelId
  );
  const cached = getCachedNotes(cacheKey);
  if (cached) {
    return cached;
  }

  if (provider === "mock" && !options.generateText) {
    const validated = NotesSchema.parse(notesFixture);
    setCachedNotes(cacheKey, validated);
    return validated;
  }

  if (provider !== "gemini" && !options.generateText) {
    throw new LlmError(
      "CONFIG_ERROR",
      `Unsupported LLM_PROVIDER: ${provider}`
    );
  }

  const generator = options.generateText ?? callGemini25;
  const fullPrompt = `${SUMMARY_PROMPT}\n\nTranscript:\n${transcriptText}`;

  // Attempt 1 + up to 1 retry on invalid JSON / schema mismatch.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await generator(fullPrompt);
    const parsed = parseNotesJson(raw);
    if (parsed) {
      setCachedNotes(cacheKey, parsed);
      return parsed;
    }
  }

  throw new LlmError(
    "INVALID_OUTPUT",
    "LLM returned invalid JSON after retry."
  );
}

/**
 * Answers a question across past meeting transcripts using mock mode or Gemini 2.5.
 */
export async function askPastMeetings(
  question: string,
  meetings: Array<{
    share_id: string;
    created_at: string;
    transcript: Line[];
    speakers: Record<string, string>;
  }>
): Promise<string> {
  if (meetings.length === 0) {
    return "No recorded meetings found yet. Record a meeting first and then ask questions about it.";
  }

  const provider = process.env.LLM_PROVIDER ?? "mock";
  if (provider === "mock") {
    const keywords = question
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 3);
    for (const m of meetings) {
      for (const line of m.transcript) {
        const lower = line.text.toLowerCase();
        if (keywords.some((kw) => lower.includes(kw))) {
          return `From meeting ${m.share_id}: "${line.text}"`;
        }
      }
    }
    const latest = meetings[0];
    return latest
      ? `Mock answer based on ${meetings.length} meeting(s). Latest (${latest.share_id}): "${latest.transcript[0]?.text ?? ""}"`
      : "No matching details found.";
  }

  if (provider !== "gemini") {
    throw new LlmError(
      "CONFIG_ERROR",
      `Unsupported LLM_PROVIDER: ${provider}`
    );
  }

  const context = meetings
    .map(
      (m) =>
        `[Meeting ${m.share_id} (${m.created_at})]\n${formatTranscriptForLlm(m.transcript, m.speakers)}`
    )
    .join("\n\n");

  const prompt = [
    "Answer the user's question using ONLY facts from the meeting transcripts below.",
    "If the answer is not in the transcripts, say you could not find it.",
    `Question: ${question}`,
    "",
    context,
  ].join("\n");

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new LlmError("CONFIG_ERROR", "GEMINI_API_KEY is not configured.");
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 },
    }),
  });

  if (!res.ok) {
    throw new LlmError(
      "UPSTREAM_ERROR",
      `Gemini API failed with status ${res.status}.`
    );
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  return (
    data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
    "No answer returned."
  );
}
