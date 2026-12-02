import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { isStubMode } from "@/engine/llm";
import { APP_NAME, DISCLAIMER, TAGLINE } from "@/app/brand";
import Nav from "@/app/components/Nav";
import AppChrome from "@/app/components/AppChrome";
import DemoSafe from "@/app/components/DemoSafe";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = { title: `${APP_NAME} - ${TAGLINE}`, description: TAGLINE };
export const dynamic = "force-dynamic";

function Logo() {
  return (
    <svg width="30" height="30" viewBox="0 0 34 34" aria-hidden>
      <rect width="34" height="34" rx="9" fill="#2257d6" />
      <circle cx="13.5" cy="17" r="7" stroke="#fff" strokeWidth="2.6" fill="none" />
      <circle cx="20.5" cy="17" r="7" stroke="#fff" strokeWidth="2.6" fill="none" opacity=".6" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const stub = isStubMode();
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen">
        {/* The landing at "/" renders its own chrome; AppChrome drops this header, main wrapper and footer there. */}
        <AppChrome header={
        <header className="sticky top-0 z-30 bg-canvas/80 backdrop-blur-xl backdrop-saturate-150">
          <div className="mx-auto flex max-w-[1760px] items-center gap-10 px-10 py-3">
            <Link href="/" className="flex items-center gap-2.5 text-[1.35rem] font-semibold tracking-[-0.02em] text-ink">
              <Logo />
              <span>Match<span className="text-accent">Lab</span></span>
            </Link>
            <Nav />
            <div className="ml-auto flex items-center gap-3">
              {stub && <span title="NEBIUS_API_KEY not set: deterministic canned outputs" className="rounded-full bg-unc-soft px-3 py-1 text-[0.85rem] font-medium text-unc">Demo mode: canned outputs</span>}
              <span className="inline-flex items-center gap-2 text-[0.9rem] font-medium text-muted">
                <span className="h-2 w-2 rounded-full bg-nv" />
                Powered by NVIDIA Nemotron
              </span>
            </div>
          </div>
        </header>
        } footer={
        <footer className="mx-auto max-w-[1760px] px-10 pb-10 pt-2 text-[0.85rem] text-muted">
          {DISCLAIMER} Running on Nebius Token Factory, zero data retention.
        </footer>
        }>{children}</AppChrome>
        <DemoSafe />
      </body>
    </html>
  );
}
