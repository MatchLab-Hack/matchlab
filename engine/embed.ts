import { createHash } from "crypto";
import { createClient, isStubMode } from "./llm";
import { costUsd, EMBED_MODEL, getModel } from "./models";
import { tokens } from "./trials";

/** Deterministic hashed bag-of-words vector for stub mode. */
export function stubVector(text: string, dim = 256): number[] {
  const v = new Array(dim).fill(0);
  for (const w of tokens(text)) v[createHash("md5").update(w).digest().readUInt16BE(0) % dim] += 1;
  return v;
}

export function cosine(a: number[], b: number[]): number {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

export async function embed(texts: string[], model = EMBED_MODEL): Promise<{ vectors: number[][]; costUsd: number; stub: boolean }> {
  if (isStubMode(model)) return { vectors: texts.map((t) => stubVector(t)), costUsd: 0, stub: true };
  const r = await createClient("nebius").embeddings.create({ model, input: texts.map((t) => t.slice(0, 4000)) });
  const tokensIn = r.usage?.prompt_tokens ?? 0;
  return { vectors: r.data.map((d) => d.embedding as number[]), costUsd: costUsd(getModel(model), { inputTokens: tokensIn, outputTokens: 0 }), stub: false };
}
