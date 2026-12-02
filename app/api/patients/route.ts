import { NextResponse } from "next/server";
import { samplePatients } from "@/engine/cases";
import { ASK_MODEL, CRITERIA_MODEL } from "@/engine/models";

export const runtime = "nodejs";
export function GET() {
  return NextResponse.json({ patients: samplePatients(), criteriaModel: CRITERIA_MODEL, askModel: ASK_MODEL });
}
