import { handleCreate, handleInfo, handleUpdate, type Deps } from "./lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const deps = (): Deps => ({ env: process.env, fetch: (...a) => fetch(...a), now: () => Date.now(), randomId: () => crypto.randomUUID() });

/** { enabled, model, label, note, maxSeconds, budget } - the voice button hides itself when enabled is false. */
export function GET() {
  return handleInfo(deps());
}

/** Mints an ephemeral OpenAI Realtime client secret (flag MATCHLAB_VOICE=on, rate limit, 3-minute cap, 10 USD budget). */
export function POST(req: Request) {
  return handleCreate(req, deps());
}

/** Heartbeat or end of a voice session; returns { remainingSeconds, stop }. */
export function PATCH(req: Request) {
  return handleUpdate(req, deps());
}
