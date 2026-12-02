import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Feature flag for the stipple morph while reading a document: MATCHLAB_STIPPLE=on|off (default off). */
export function GET() {
  return NextResponse.json({ on: (process.env.MATCHLAB_STIPPLE ?? "off").trim().toLowerCase() === "on" });
}
