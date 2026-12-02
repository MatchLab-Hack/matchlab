import { NextResponse } from "next/server";
import { samplePatients } from "@/engine/cases";

export const runtime = "nodejs";
export function GET() {
  return NextResponse.json({ patients: samplePatients() });
}
