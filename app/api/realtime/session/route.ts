import { handleCreate, handleInfo, handleUpdate, type Deps, type Kv } from "./lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { getCloudflareContext } from "@opennextjs/cloudflare";

/** Cloudflare KV binding when running on the Worker; undefined on Node (Vercel mirror, tests). */
function kv() {
  try {
    return (getCloudflareContext().env as { MATCHLAB_VOICE_KV?: Kv }).MATCHLAB_VOICE_KV;
  } catch {
    return undefined;
  }
}

const deps = (): Deps => ({ kv: kv(), env: process.env, fetch: (...a) => fetch(...a), now: () => Date.now(), randomId: () => crypto.randomUUID() });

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
