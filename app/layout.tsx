import "./design-tokens.css";
import "./globals.css";
import Link from "next/link";
import type { Metadata, Viewport } from "next";
import { isStubMode } from "@/engine/llm";
import { APP_NAME, DISCLAIMER, PRIVACY, TAGLINE } from "@/app/brand";
import { mono, sans, serif } from "@/app/fonts";
import Nav from "@/app/components/Nav";
import AppChrome from "@/app/components/AppChrome";
import DemoSafe from "@/app/components/DemoSafe";
import { GITHUB_URL, GitHubIcon } from "@/app/components/GitHubLink";

export const metadata: Metadata = { title: `${APP_NAME} - ${TAGLINE}`, description: TAGLINE };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content" };
export const dynamic = "force-dynamic";

/** Our mark: two overlapping rings (patient and trial), drawn in ink like on the landing. */
function Logo() {
  return (
    <svg width="24" height="24" viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
      <circle cx="13.5" cy="17" r="7" />
      <circle cx="20.5" cy="17" r="7" opacity=".55" />
    </svg>
  );
}

const PILL = "relative flex items-center gap-1.5 rounded-xl bg-canvas/70 p-1.5 ring-1 ring-ink/[0.06] backdrop-blur-md";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const stub = isStubMode();
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body className="flex min-h-screen flex-col">
        {/* The landing at "/" renders its own chrome; AppChrome drops this header, main wrapper and footer there. */}
        <AppChrome header={
        <header className="sticky top-0 z-30">
          <div className="mx-auto flex max-w-[1760px] items-center justify-between gap-3 px-3 py-3 sm:gap-6 sm:px-10">
            <div className={`${PILL} shrink-0`}>
              <Link href="/" aria-label="MatchLab home" className="flex items-center gap-2.5 rounded-lg py-2 pl-2 pr-2 text-[1rem] font-medium tracking-[-0.01em] text-ink sm:pl-3 sm:pr-5">
                <Logo />
                <span className="hidden sm:inline">MatchLab</span>
              </Link>
            </div>
            {/* min-w-0 + overflow-x-auto: on phones the nav scrolls inside its pill instead of widening the page */}
            <div className="flex min-w-0 items-center gap-3">
              {stub && <span title="NEBIUS_API_KEY not set: deterministic canned outputs" className="hidden rounded-full bg-unc-soft px-3 py-1 text-[0.8rem] font-medium text-unc lg:inline">Demo mode: canned outputs</span>}
              <div className={`${PILL} min-w-0 overflow-x-auto [scrollbar-width:none]`}>
                <Nav />
                <span className="mx-1.5 hidden h-4 w-px bg-line-strong md:block" aria-hidden />
                <span className="hidden items-center gap-2 whitespace-nowrap px-3 py-2 text-[0.85rem] font-medium text-muted md:inline-flex">
                  <span className="h-2 w-2 rounded-full bg-nv" />
                  NVIDIA Nemotron
                </span>
              </div>
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" title="MatchLab on GitHub" aria-label="Code on GitHub" className={`${PILL} press shrink-0 inline-flex items-center gap-2 px-3 py-2 text-[0.85rem] font-medium text-muted hover:text-ink`}>
                <GitHubIcon />
                <span className="hidden sm:inline">Code</span>
              </a>
            </div>
          </div>
        </header>
        } footer={
        <footer className="mt-6 border-t border-dashed border-line">
          <div className="mx-auto flex max-w-[1760px] flex-col items-start justify-between gap-3 px-4 py-6 text-[0.85rem] sm:flex-row sm:items-center sm:gap-6 sm:px-10 text-muted">
            <span className="max-w-[1100px]">{DISCLAIMER} {PRIVACY}</span>
            <span className="flex shrink-0 items-center gap-6">
              <Link href="/how-it-works" className="hover:text-ink">How it works</Link>
              <span className="text-ink"><Logo /></span>
            </span>
          </div>
        </footer>
        }>{children}</AppChrome>
        <DemoSafe />
      </body>
    </html>
  );
}
