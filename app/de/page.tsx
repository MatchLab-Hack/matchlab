import type { Metadata } from "next";
import GermanLetter from "./GermanLetter";

export const metadata: Metadata = { title: "MatchLab - German doctor's letter" };

export default function GermanLetterPage() {
  return <GermanLetter />;
}
