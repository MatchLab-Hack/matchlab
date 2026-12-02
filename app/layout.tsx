import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { isStubMode } from "@/engine/llm";
import { APP_NAME, DISCLAIMER, TAGLINE } from "@/app/brand";
import Nav from "@/app/components/Nav";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = { title: `${APP_NAME} - ${TAGLINE}`, description: TAGLINE };
export const dynamic = "force-dynamic";

function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden>
      <rect width="34" height="34" rx="9" fill="#1f5bd6" />
      <circle cx="17" cy="17" r="8" stroke="#fff" strokeWidth="2.6" fill="none" />
      <path d="M13.2 17.2l2.9 2.9 5-5.6" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const stub = isStubMode();
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen">
        <header className="sticky top-0 z-30 border-b border-line bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-[1760px] items-center gap-10 px-10 py-3.5">
            <Link href="/" className="flex items-center gap-3 text-[1.55rem] font-bold tracking-tight text-ink">
              <Logo />
              {APP_NAME}
            </Link>
            <Nav />
            <div className="ml-auto flex items-center gap-3">
              {stub && <span title="NEBIUS_API_KEY not set: deterministic canned outputs" className="rounded-full bg-unc-soft px-3.5 py-1 text-[0.9rem] font-semibold text-unc">Demo mode: canned outputs</span>}
              <span className="inline-flex items-center gap-2 rounded-full border border-line-strong px-3.5 py-1 text-[0.9rem] font-semibold text-ink">
                <span className="h-2.5 w-2.5 rounded-full bg-[#76b900]" />
                Powered by NVIDIA Nemotron
              </span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1760px] px-10 py-9">{children}</main>
        <footer className="mx-auto max-w-[1760px] px-10 pb-10 pt-2 text-[0.95rem] text-muted">
          {DISCLAIMER} Running on Nebius Token Factory, zero data retention.
        </footer>
      </body>
    </html>
  );
}
