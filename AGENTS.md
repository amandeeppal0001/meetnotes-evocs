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
```
apps/web/src/
  audio/       capture.ts, worklet.ts, mixer.ts
  engines/     types.ts, deepgram.ts, mock.ts
  app/         page.tsx, record/, notes/[id]/
  app/api/     deepgram-token/, summarize/, meetings/, ask/, webhook/
  lib/         llm.ts, db.ts, schema.ts, cache.ts, usage.ts
fixtures/      clip_30s.wav, meeting_3min.wav, expected.json, notes.json
docs/          ARCHITECTURE.md
```
Do not add top-level folders without approval.

## Credit protection (most important)
1. `STT_PROVIDER=mock|deepgram` and `LLM_PROVIDER=mock|gemini`. **Default is `mock`.** Real calls only when set explicitly.
2. UI work and all tests use `MockEngine` (replays `fixtures/expected.json` with real timing) and a saved LLM response.
3. Cache every LLM call by `sha256(transcript + prompt + model)`.
4. `lib/usage.ts` counts Deepgram minutes and refuses new sessions past `DAILY_STT_MINUTES_CAP` (default 30).
5. Auto-stop recording after 20 minutes and on tab close.
6. Never retry or loop paid calls. CI and tests use mock only.
7. Tune prompts on saved transcripts, never on new audio.

## Engine contract (never change silently)
```ts
type Line = { id: string; text: string; speaker: number; startMs: number; endMs: number; isFinal: boolean };
interface TranscriptionEngine {
  start(stream: MediaStream, opts: { language: string }): Promise<void>;
  stop(): Promise<void>;
  on(event: 'partial' | 'final' | 'error' | 'status', cb: (e: unknown) => void): void;
}
```
UI components depend only on this interface.

## Coding rules
- TypeScript strict; `any` only at the SDK boundary, with a comment.
- Secrets only in env vars. Never commit `.env*`. Keep `.env.example` current. `DEEPGRAM_API_KEY`, `GEMINI_API_KEY` and the Supabase service key are server-side only. The browser gets only a short-lived Deepgram token.
- Validate all API input and all LLM output with zod. On invalid LLM JSON retry once, then return a typed error.
- Every API route: size limit, basic rate limit, typed errors.
- `/notes/[id]`: read-only, `noindex`, `id = nanoid(10)`, writes only through server routes.
- Audio to Deepgram: 16 kHz mono Int16 PCM in 100 ms chunks from an AudioWorklet. No MediaRecorder for streaming.
- Call `audioContext.resume()` inside the click handler.
- Feature-detect tab audio: if `getAudioTracks().length === 0`, show "Tick Share tab audio". Safari/Firefox get mic-only with a message.
- Show a consent notice before recording, a REC indicator, and a live lag badge.
- Handle: mic denied, tab shared without audio, socket drop (reconnect with backoff, keep buffered audio), token expiry (fetch a new token).

## Workflow for every task
1. Use Planning mode. Write a plan with files, tests and a time estimate. Wait for approval.
2. One phase per task. Commit after each phase (`feat:`, `fix:`, `test:`, `docs:`).
3. Run `pnpm lint && pnpm typecheck && pnpm test` before finishing.
4. For UI, verify with the browser agent in mock mode using Chrome flags:
   `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=fixtures/meeting_3min.wav`
5. Report: what changed, what was tested, what is risky.
6. No refactors of working code, no new dependencies without a stated reason, no scope expansion.

## Definition of done (per feature)
Works in mock mode, works once with real Deepgram, has a test, has loading/empty/error states, no console errors.

## Out of scope
Accounts/auth, payments, mobile apps, Safari tab audio, self-hosted models, vector databases.
