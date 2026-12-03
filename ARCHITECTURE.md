# ARCHITECTURE.md: MeetNotes (Deepgram edition, 21-hour build)

## 1. Goals and non-goals
**Goals:** live transcript (<2 s lag) with diarization and timestamps, notes on stop, read-only share link, Chrome/Edge desktop.
**Non-goals:** accounts, payments, self-hosted models, Safari tab audio.

## 2. Why Deepgram, and the design it allows
Deepgram's streaming API returns interim and final results with per-word speaker IDs when `diarize=true`. The browser can connect to it directly, so **there is no WebSocket server to build or host**. That removes the biggest time risk in the project. The only backend is a few short serverless routes.

> Verify before building: current free credit and whether it needs a card, the Nova-3 streaming diarization parameters, and how the browser authenticates a WebSocket with a temporary token. All are in Deepgram's docs. If the credit is gone, the fallback is the `MockEngine` demo path.

## 3. System diagram
```
BROWSER (Chrome/Edge)
 ┌───────────────────────────────────────────────────────────┐
 │ UI (Next.js)                                              │
 │  Record page: Mic | Tab | Stop | Highlight(H) | lag badge │
 │                                                           │
 │ audio/capture.ts  getUserMedia + getDisplayMedia          │
 │ audio/mixer.ts    AudioContext: mic + tab → one mono mix  │
 │ audio/worklet.ts  resample → 16 kHz Int16, 100 ms chunks  │
 │                                                           │
 │ TranscriptionEngine (interface)                           │
 │   ├─ DeepgramEngine ── WebSocket ──► Deepgram live API    │
 │   └─ MockEngine     (fixtures, default in dev/tests)      │
 └──────────────┬────────────────────────────────────────────┘
                │ fetch
                ▼
 Next.js API routes (Vercel, short-lived)
   POST /api/deepgram-token   key → temporary token
   POST /api/meetings         save transcript, return share id
   POST /api/summarize        transcript → Gemini → notes JSON
   POST /api/ask              question + past transcripts → answer   (stretch)
   POST /api/webhook          send action items to Jira/ADO URL      (stretch)
                │
                ▼
 Supabase Postgres (meetings)        Gemini API (notes)
```

## 4. Audio pipeline
1. **Mic:** `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })`.
2. **Tab:** `getDisplayMedia({ video: true, audio: true })`. Discard the video track. If there is no audio track, show a message and continue with mic only.
3. **Mix:** both streams into one `AudioContext` via `MediaStreamAudioSourceNode` into one `GainNode`, so diarization hears every voice on a single channel.
4. **Worklet:** `AudioWorkletProcessor` downsamples to 16 kHz, converts Float32 to Int16, posts a 100 ms (3200-byte) chunk to the main thread.
5. **Send:** main thread writes each chunk to the Deepgram socket. A `KeepAlive` message goes out during silence.
6. **Local copy:** keep chunks in memory (capped) so a dropped socket can resend buffered audio after reconnecting.
7. **Time base:** `startMs` and `endMs` come from Deepgram's `start` + `duration`, which count from the first audio byte. Lag = `now - (sessionStart + endMs)`, shown live.

Deepgram connection URL parameters (check against docs):
`model=nova-3&language=en&encoding=linear16&sample_rate=16000&channels=1&diarize=true&interim_results=true&smart_format=true&punctuate=true&endpointing=300&utterance_end_ms=1000`

## 5. Engine contract
```ts
type Line = {
  id: string; text: string; speaker: number;   // 0,1,2...
  startMs: number; endMs: number; isFinal: boolean;
};
interface TranscriptionEngine {
  start(stream: MediaStream, opts: { language: string }): Promise<void>;
  stop(): Promise<void>;
  on(event: 'partial' | 'final' | 'error' | 'status', cb: (e: unknown) => void): void;
}
```
**DeepgramEngine mapping:**
- Each `Results` message has `channel.alternatives[0].words[]`, each word with `speaker`, `start`, `end`.
- Group consecutive words by `speaker` into lines. A speaker change inside one message starts a new line.
- `is_final=false` → emit `partial` (grey). `is_final=true` → emit `final` (replaces the partials for that span).
- Live speaker IDs can shift in early audio. Treat them as provisional and see section 7.

## 6. Data model (Supabase)
```sql
create table meetings (
  id          uuid primary key default gen_random_uuid(),
  share_id    text unique not null,          -- nanoid(10)
  title       text,
  created_at  timestamptz default now(),
  duration_ms integer,
  language    text default 'en',
  transcript  jsonb not null,                -- Line[]
  speakers    jsonb default '{}',            -- {"0":"Speaker 1"}
  highlights  jsonb default '[]',            -- [{ms, note}]
  notes       jsonb                          -- {summary, decisions[], action_items[]}
);
alter table meetings enable row level security;
-- No public policies. Server routes use the service role key.
```
Notes JSON (zod schema in `lib/schema.ts`):
```json
{ "summary": "string",
  "decisions": ["string"],
  "action_items": [{ "task": "string", "owner": "string|null", "due": "string|null" }] }
```

## 7. Speaker labels: live vs final
- **Live:** use Deepgram's streaming diarization output directly. Label as "Speaker 1, Speaker 2".
- **Stop:** the transcript is saved as-is. Do not add a second pass in the 21-hour plan.
- **Optional upgrade (only if time remains):** on stop, send the recorded audio to Deepgram's pre-recorded endpoint with `diarize=true` and replace labels for better consistency. This costs one extra call per meeting.
- **Rename speakers:** the notes page lets viewers map "Speaker 1" to a name locally (no write). The owner can rename on the record page before sharing; it saves to `speakers`.
- **Demo tip:** two people, close to the mic, speaking in turns. Avoid overlap.

## 8. API routes
| Route | Input | Output | Notes |
|---|---|---|---|
| `POST /api/deepgram-token` | none | `{ token, expiresIn }` | Calls Deepgram's token-grant endpoint with the server key. Checks the usage cap. Rate-limited. |
| `POST /api/meetings` | transcript, duration, highlights | `{ shareId }` | zod validated, 2 MB limit. |
| `POST /api/summarize` | `{ shareId }` | notes JSON | Reads transcript, calls Gemini, validates, retries once, stores notes. Cached by hash. |
| `GET /notes/[id]` | page | server-rendered notes | Read-only, `noindex`. |
| `POST /api/ask` | `{ question }` | `{ answer }` | Stretch. Puts last N transcripts into the prompt. |
| `POST /api/webhook` | `{ url, shareId }` | `{ ok }` | Stretch. Posts action items as JSON. |

**Summary prompt rules:** return only JSON; use only facts from the transcript; use speaker names or "Speaker N" for owners; never invent due dates (use null).

## 9. 21-hour plan (strict time-boxes)
| # | Phase | Hours | Cumulative | Exit check |
|---|---|---|---|---|
| 0 | Repo, AGENTS.md, scaffold, env, Vercel + Supabase + Deepgram keys | 1.5 | 1.5 | App deploys, token route returns a token |
| 1 | Engine interface + MockEngine + fixtures | 1.5 | 3 | Mock replays a transcript in a test |
| 2 | Record UI: live list, speaker chips, timestamps, lag badge, Stop | 3 | 6 | Full UI works in mock mode |
| 3 | Audio: mic, tab, mixer, worklet, DeepgramEngine, reconnect | 4.5 | 10.5 | Real speech streams with speaker labels, lag < 2 s |
| 4 | Stop flow: save meeting, `/api/summarize` (Gemini + zod + cache) | 3 | 13.5 | Notes appear after stop |
| 5 | Share page `/notes/[id]`, read-only, clickable timestamps | 2 | 15.5 | Opens in incognito |
| 6 | Hardening: errors, mic denied, no tab audio, caps, consent, rate limit | 2 | 17.5 | No console errors |
| 7 | Stretch (in order): highlights (H key) → webhook button → ask-past-meetings → language dropdown | 2 | 19.5 | Each works or is cut |
| 8 | Demo prep: fallback replay, 3 full rehearsals, README, short demo script | 1.5 | 21 | Rehearsed end to end |

**Cut order if behind:** language dropdown → ask-past-meetings → webhook → highlights. Never cut Phase 6 or 8.
**Checkpoint rule:** at hour 10.5, if live Deepgram diarization is not working, stop everything else and fix it. It is the compulsory feature.

## 10. Antigravity workflow
- Hour 0: paste AGENTS.md and ARCHITECTURE.md into the repo, then ask the agent to summarize both back to you.
- Use Planning mode per phase. Approve plans that list files, tests and an estimate.
- Run two agents in parallel when safe: e.g. Phase 2 (UI) and Phase 1 fixtures; Phase 5 (share page) while you test Phase 3 audio by hand.
- Do audio and Deepgram debugging yourself in the browser. Agents are weakest at real-microphone behavior.
- Use the browser agent for mock-mode UI checks and the incognito share-link check.

## 11. Testing and credit use
- Mock mode for all UI and unit tests (free, unlimited).
- Real Deepgram budget: about 10 short runs (30 s) while building, 3 full rehearsals (3-5 min), then the demo. Keep the total under about 30 minutes of audio.
- Test with the Chrome fake-mic flags and `fixtures/meeting_3min.wav` so you never need to speak.
- Tests worth writing: grouping words into speaker lines; reconnect resends buffered audio; summarize rejects invalid JSON then retries; share page has no edit controls.

## 12. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Deepgram credit exhausted or key blocked | Usage cap; `MockEngine` fixture replay as demo fallback; keep a cached notes result |
| Venue Wi-Fi fails | Phone hotspot; replay mode; pre-generated share link |
| Speaker IDs flip mid-meeting | Turn-taking demo; optional pre-recorded diarization pass; rename-speaker control |
| Tab audio not shared by the user | Clear instruction text and a detector that warns immediately |
| Token expires mid-call | Fetch a new token and reconnect, resending buffered audio |
| LLM returns bad JSON | zod validation, one retry, friendly error |
| Echo (mic hears tab speakers) | Use headphones in the demo |

## 13. Demo script (3 minutes)
1. Open the link, click Record, tick Mic (and Tab if showing a call). Show the consent notice.
2. Two people talk in turns for about a minute. Point at the lag badge and speaker colors.
3. Press H to highlight a moment.
4. Stop. Notes appear in seconds.
5. Open the share link in an incognito window. Click a timestamp to jump. Show action items.
6. If time: click "Send to Jira" (webhook) and show it arriving.

## 14. Env vars (`.env.example`)
```
STT_PROVIDER=mock
LLM_PROVIDER=mock
DEEPGRAM_API_KEY=
GEMINI_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
DAILY_STT_MINUTES_CAP=30
MAX_RECORDING_MINUTES=20
```
