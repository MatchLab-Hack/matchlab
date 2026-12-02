# Voice layer (optional, off by default)

OpenAI Realtime is only the ear and the voice.
Every clinical answer comes from MatchLab's NVIDIA Nemotron tools, which the browser runs against our own API and hands back to the Realtime session.
UI label: "Voice: OpenAI Realtime - Reasoning: NVIDIA Nemotron".
Honesty note (UI and submission): "Voice demo layer via OpenAI Realtime; production uses an open speech model on EU servers; patient reasoning always on Nemotron."
Synthetic demo patients only.

## Switch it on

Server env, never in the browser or the repo:

- `MATCHLAB_VOICE=on` (anything else, or unset, keeps voice off; the mic button then renders nothing).
- `OPENAI_API_KEY` (Cloudflare: `npx wrangler secret put OPENAI_API_KEY`; Vercel: `vercel env add OPENAI_API_KEY production`).

## Server contract: `app/api/realtime/session/route.ts`

- `GET` returns `{ enabled, model, label, note, maxSeconds, budget: { limitUsd, spentUsd, reservedUsd } }`.
- `POST` mints an ephemeral client secret (`POST /v1/realtime/client_secrets`, 60 s TTL) with the server-side session config: `gpt-realtime-2.1`, English, short replies, voice `marin`, semantic VAD, input transcription, tools `screen_patient`, `ask_matchlab`, `what_if`.
  Returns `{ sessionId, clientSecret, expiresAt, model, callsUrl, maxSeconds, label, note }`.
  Errors: 403 flag off, 503 no key, 409 a session is already live for this IP, 429 rate limit (4 sessions per 10 min per IP) or budget used up, 502 OpenAI refused.
- `PATCH { sessionId, event: "heartbeat" | "end", callId?, usage? }` returns `{ elapsedSeconds, remainingSeconds, stop }`.
  The client heartbeats every 10 s and hangs up when `stop` is true; the server also hangs up the call itself (`POST /v1/realtime/calls/{call_id}/hangup`) once 180 s have passed.

## Cost guard

- Hard cap 180 s per session, counted server-side from the moment the secret is minted; the client also stops itself at 180 s.
- A session that stops heartbeating for 30 s is closed and charged.
- Estimate per session: `max(seconds / 60 * 0.30 USD, tokenUsd)`, where `tokenUsd` sums the `response.done` usage the client reports at gpt-realtime-2.1 list prices (audio in 32, cached 0.40, audio out 64, text in 4, text out 24 USD per 1M tokens).
  0.30 USD per minute deliberately over-estimates (about 600 audio-in and 1,200 audio-out tokens per minute is roughly 0.10 USD, plus transcription and context re-reads).
- Every live session reserves its worst case (0.90 USD) until it ends; a new session is refused when `spent + reserved + 0.90 > 10 USD`.
- The ledger is in memory per server instance (Worker isolate); a cold start resets it, so keep the OpenAI project spend limit as the hard backstop.

## Client: `app/components/voice/`

```tsx
import { VoiceButton, VoiceLabel } from "@/app/components/voice";

<VoiceButton
  context={{ note, result }}             // patient note + MatchResult on screen
  onContextChange={(c) => ...}           // screen_patient produced a new baseline
  onToolStart={(name, args) => ...}      // show "Nemotron is checking" in the live panel
  onToolResult={(o) => ...}              // o.raw is the API response (MatchResult or Ask answer)
  onTranscript={({ role, text }) => ...} // add spoken turns to the chat
  onAudioLevel={(level, who) => ...}     // 0..1 at ~30 fps: pulse the orchestrator orb
  endpoints={{ match: "/api/match", ask: "/api/ask" }} // optional override
/>
<VoiceLabel />                           // label + honesty note for the live panel
```

Agent chat: the one-line hook in `app/agent/page.tsx` is `return <AgentChatVoice />;` instead of `return <AgentChat />;` (import from `@/app/components/voice/AgentChatVoice`).
With voice off it renders exactly the plain `AgentChat`; with voice on it puts the blue mic into the composer's `composerAccessory` slot.
In the chat, `ask_matchlab` and `what_if` go to the Nemotron 3.5 Super VL orchestrator (`/api/agent-chat`) with the screening the chat has open, and `api.setAudioLevel` pulses the orchestrator orb with the voice.
If `ComposerApi` later carries `session` and `send` resolves to the `AgentReply`, voice switches to real chat turns (visible in the conversation and the orb trace) without other changes.

Outside the chat, tools route to `/api/match` (`screen_patient`, `what_if`) and `/api/ask` (`ask_matchlab`).
Results are compacted to verdicts, quoted evidence and open questions, and the model is told to speak only those.
Debug: `window.__MATCHLAB_VOICE_DEBUG = true` records every Realtime event in `window.__MATCHLAB_VOICE_EVENTS`.
