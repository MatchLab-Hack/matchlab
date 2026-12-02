import "./design-tokens.css";
import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { isStubMode } from "@/engine/llm";
import { APP_NAME, DISCLAIMER, TAGLINE } from "@/app/brand";
import { mono, sans, serif } from "@/app/fonts";
import Nav from "@/app/components/Nav";
import AppChrome from "@/app/components/AppChrome";
import DemoSafe from "@/app/components/DemoSafe";

export const metadata: Metadata = { title: `${APP_NAME} - ${TAGLINE}`, description: TAGLINE };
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
          <div className="mx-auto flex max-w-[1760px] items-center justify-between gap-6 px-10 py-3">
            <div className={PILL}>
              <Link href="/" className="flex items-center gap-2.5 rounded-lg py-2 pl-3 pr-5 text-[1rem] font-medium tracking-[-0.01em] text-ink">
                <Logo />
                <span>MatchLab</span>
              </Link>
            </div>
            <div className="flex items-center gap-3">
              {stub && <span title="NEBIUS_API_KEY not set: deterministic canned outputs" className="rounded-full bg-unc-soft px-3 py-1 text-[0.8rem] font-medium text-unc">Demo mode: canned outputs</span>}
              <div className={PILL}>
                <Nav />
                <span className="mx-1.5 h-4 w-px bg-line-strong" aria-hidden />
                <span className="inline-flex items-center gap-2 px-3 py-2 text-[0.85rem] font-medium text-muted">
                  <span className="h-2 w-2 rounded-full bg-nv" />
                  NVIDIA Nemotron
                </span>
              </div>
            </div>
          </div>
        </header>
        } footer={
        <footer className="mt-6 border-t border-dashed border-line">
          <div className="mx-auto flex max-w-[1760px] items-center justify-between gap-6 px-10 py-6 text-[0.85rem] text-muted">
            <span>{DISCLAIMER} Personal data is removed from patient text before every model call. Running on Nebius Token Factory.</span>
            <span className="flex items-center gap-6">
              <Link href="/partners" className="hover:text-ink">How MatchLab is built</Link>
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
