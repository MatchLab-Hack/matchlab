import type { Metadata } from "next";
import PitchDeck from "./PitchDeck";

export const metadata: Metadata = { title: "MatchLab - Pitch", description: "MatchLab: the right trial for the right patient, on open models." };

export default function PitchPage() {
  return <PitchDeck />;
}
