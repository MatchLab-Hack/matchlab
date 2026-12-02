"use client";
/**
 * MATCHLAB_BOTS=on|off (default off): bot avatars instead of the plain orbs. Read once per page from /api/bots,
 * so flipping the env var and redeploying is enough (no rebuild-time inlining).
 */
import { useEffect, useState } from "react";

let flag: Promise<boolean> | null = null;
const load = () => (flag ??= fetch("/api/bots").then((r) => (r.ok ? r.json() : { on: false })).then((d: { on?: boolean }) => !!d.on).catch(() => false));

/** true when the bot avatars are switched on (false until known, so the orbs render first and never flash). */
export function useBots(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { let live = true; load().then((v) => { if (live) setOn(v); }); return () => { live = false; }; }, []);
  return on;
}
