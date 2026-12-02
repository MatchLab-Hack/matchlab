import { NextResponse } from "next/server";
import { samplePatients } from "@/lib/cases";

export const runtime = "nodejs";
export function GET() {
  return NextResponse.json({ patients: samplePatients() });
}
