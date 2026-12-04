import { z } from "zod";

export const LineSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  speaker: z.number().int().min(0),
  speakerName: z.string().max(80).optional(),
  startMs: z.number().min(0),
  endMs: z.number().min(0),
  isFinal: z.boolean(),
});

export const HighlightSchema = z.object({
  ms: z.number().min(0),
  note: z.string().max(500).optional(),
});

export const ActionItemSchema = z.object({
  task: z.string().min(1),
  owner: z.string().nullable(),
  due: z.string().nullable(),
});

export const NotesSchema = z.object({
  summary: z.string().min(1),
  decisions: z.array(z.string()),
  action_items: z.array(ActionItemSchema),
});

export const SpeakerEventSchema = z.object({
  participantId: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  tStart: z.number().min(0),
  tEnd: z.number().min(0),
});

export const CreateMeetingInputSchema = z.object({
  title: z.string().max(200).optional(),
  durationMs: z.number().int().min(0).optional(),
  language: z.string().min(2).max(16).default("en"),
  transcript: z.array(LineSchema).min(1),
  speakers: z.record(z.string(), z.string()).default({}),
  highlights: z.array(HighlightSchema).default([]),
  speakerEvents: z.array(SpeakerEventSchema).optional(),
});

export const SummarizeInputSchema = z.object({
  shareId: z.string().min(1).max(32),
});

export type Notes = z.infer<typeof NotesSchema>;
export type Highlight = z.infer<typeof HighlightSchema>;
export type CreateMeetingInput = z.infer<typeof CreateMeetingInputSchema>;
export type SummarizeInput = z.infer<typeof SummarizeInputSchema>;
