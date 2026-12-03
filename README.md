# MeetNotes — "Open a tab. Start talking."

Browser app that records your microphone and/or a shared Chrome/Edge tab, streams live diarized transcription (<2 s lag) directly to Deepgram Nova-3 via short-lived tokens, and generates structured meeting notes (summary, decisions, action items) with a read-only share link on stop.

## Stack
- **Frontend & API:** Next.js 15 (App Router), TypeScript strict, Tailwind CSS
- **Speech-to-Text:** Deepgram Nova-3 live WebSocket (`diarize=true`, 16 kHz mono Int16 PCM via `AudioWorklet`)
- **Summarization & Q&A:** Gemini 2.5 Flash (`gemini-2.5-flash`) with `zod` validation and SHA-256 caching
- **Storage:** Supabase Postgres (with automatic in-memory fallback when unconfigured)
- **Tests:** Vitest

## Quickstart (Mock Mode — $0, no keys needed)
```powershell
pnpm install
pnpm dev
```
Open `http://localhost:3000/record` in desktop Chrome or Edge. By default, `STT_PROVIDER=mock` and `LLM_PROVIDER=mock`.

## Live Mode Setup (Deepgram + Gemini 2.5 + Supabase)

1. **Create the Supabase table** in SQL Editor:
   ```sql
   create table meetings (
     id          uuid primary key default gen_random_uuid(),
     share_id    text unique not null,
     title       text,
     created_at  timestamptz default now(),
     duration_ms integer,
     language    text default 'en',
     transcript  jsonb not null,
     speakers    jsonb default '{}',
     highlights  jsonb default '[]',
     notes       jsonb
   );
   alter table meetings enable row level security;
   grant all on table public.meetings to service_role;
   ```

2. **Configure `apps/web/.env.local`** (or Vercel Environment Variables):
   ```env
   STT_PROVIDER=deepgram
   LLM_PROVIDER=gemini
   DEEPGRAM_API_KEY=your_deepgram_key
   GEMINI_API_KEY=your_gemini_key
   SUPABASE_URL=https://your-project.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
   DAILY_STT_MINUTES_CAP=30
   MAX_RECORDING_MINUTES=20
   ```

3. **Run checks:**
   ```powershell
   pnpm lint && pnpm typecheck && pnpm test && pnpm build
   ```

## 3-Minute Stage Demo Script & Fail-Safes
1. **Setup:** Open `/record`, show the consent notice, keep **Mic: On** (and **Tab Audio: On** + tick *Share tab audio* if demoing a call tab).
2. **Live Diarization:** Two people speak in turns for ~45–60 seconds. Point out the `REC` indicator, `<2 s` lag badge, `MM:SS` timestamps, and color-coded speaker badges. Press **H** (or click **Highlight (H)**) to bookmark a key moment.
3. **Instant Notes:** Click **Stop Recording**. Gemini 2.5 generates Summary, Decisions, and Action Items in seconds.
4. **Share Link:** Click **Open Share Link** and open `/notes/[id]` in an **Incognito** window. Click a highlight or timestamp to jump to that line.
5. **Wi-Fi / API Fail-Safe:** If the venue network drops, **triple-click the `MeetNotes` logo** on `/record` to instantly populate the saved transcript and notes from `fixtures/`.
