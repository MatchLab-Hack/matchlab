import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Feature flag for the bot avatars: MATCHLAB_BOTS=on|off (default off). */
export function GET() {
  return NextResponse.json({ on: (process.env.MATCHLAB_BOTS ?? "off").trim().toLowerCase() === "on" });
}
