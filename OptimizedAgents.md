# AGENTS.md: MeetNotes ("Open a tab. Start talking.")

Rules for every AI agent in this repo. Read this and `docs/ARCHITECTURE.md` before planning any task. If a request conflicts with this file, stop and ask.

## Mission
Browser app that records the mic and/or a shared Chrome/Edge tab, streams live transcription with speaker labels (diarization) and timestamps (<2 s lag), and on stop produces summary + decisions + action items and a read-only share link.

## Hard constraints
- **Total build budget: 21 hours.** Time-box every task. If a task passes 1.5x its estimate, ship the simplest working version and move on.
- **$0 budget.** Free tiers only: Vercel Hobby, Supabase free, Deepgram signup credit, Gemini API free tier. Never require a credit card.
- **Speech engine is Deepgram only** (Nova-3, streaming, `diarize=true`). Do not build Whisper, Azure or self-hosted engines.
- **Must ship first:** mic capture, tab capture, streaming transcript, speaker labels + timestamps on every line, notes on stop, share link, Chrome + Edge support.
- Stretch goals only after the must-ship checklist passes (see ARCHITECTURE.md section 9).

## Stack (do not change without approval)
- Next.js 15 (App Router), TypeScript strict, Tailwind
- Deepgram live WebSocket opened from the browser with a short-lived token
- Gemini API for notes; output validated with zod
- Supabase Postgres for meetings and share links
- Vitest (unit), one Playwright e2e test
- Deploy on Vercel

## Repo layout
```text
apps/web/src/
  audio/       capture.ts, worklet.ts, mixer.ts
  engines/     types.ts, deepgram.ts, mock.ts
  app/         page.tsx, record/, notes/[id]/
  app/api/     deepgram-token/, summarize/, meetings/, ask/, webhook/
  lib/         llm.ts, db.ts, schema.ts, cache.ts, usage.ts
fixtures/      clip_30s.wav, meeting_3min.mp4, expected.json, notes.json
docs/          ARCHITECTURE.md