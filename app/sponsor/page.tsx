import type { Metadata } from "next";
import { listLocalTrials } from "@/engine/trials";
import Sponsor from "./Sponsor";
import type { Snapshot } from "./lib";
import snapshot from "./snapshot.json";

export const metadata: Metadata = { title: "Sponsor view - MatchLab", description: "Pick a trial and see which demo patients match, ranked, with open questions and cost." };

export default async function SponsorPage({ searchParams }: { searchParams: Promise<{ trial?: string | string[] }> }) {
  const { trial } = await searchParams;
  const catalog = listLocalTrials().map((t) => ({ nctId: t.nctId, title: t.title }));
  return <Sponsor snapshot={snapshot as Snapshot} catalog={catalog} initialTrial={typeof trial === "string" ? trial.trim().toUpperCase() : undefined} />;
}
