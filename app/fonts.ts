import { Geist, Geist_Mono, Newsreader } from "next/font/google";

// Free equivalents of the reference type system, all SIL Open Font License 1.1 (Google Fonts).
export const serif = Newsreader({ subsets: ["latin"], variable: "--ml-serif", display: "swap", style: ["normal"] });
export const sans = Geist({ subsets: ["latin"], variable: "--ml-sans", display: "swap" });
export const mono = Geist_Mono({ subsets: ["latin"], variable: "--ml-mono", display: "swap" });
