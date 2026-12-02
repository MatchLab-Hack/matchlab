import { NextResponse } from "next/server";
import { askMatchLab, type AskInput } from "@/engine/ask";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Partial<AskInput>;
    if (!body.question?.trim() || !body.result || !Array.isArray(body.result.criteria)) {
      return NextResponse.json({ error: "Provide question and result (trial entry with criteria)" }, { status: 400 });
    }
    return NextResponse.json(await askMatchLab({ nctId: body.nctId ?? body.result.nctId ?? "", question: body.question, result: body.result, note: body.note }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}
