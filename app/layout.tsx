import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { isStubMode } from "@/engine/llm";
import { APP_NAME, DISCLAIMER, TAGLINE } from "@/app/brand";

export const metadata: Metadata = { title: `${APP_NAME} - ${TAGLINE}`, description: TAGLINE };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const stub = isStubMode();
  return (
    <html lang="en">
      <body className="min-h-screen text-[17px]">
        <header className="flex flex-wrap items-center gap-5 border-b border-stone-200 bg-white px-6 py-3">
          <Link href="/" className="text-2xl font-bold tracking-tight">{APP_NAME}</Link>
          <nav className="flex gap-4 text-stone-600">
            <Link href="/" className="hover:underline">Screen</Link>
            <Link href="/batch" className="hover:underline">Batch</Link>
            <Link href="/eval" className="hover:underline">Eval</Link>
            <Link href="/models" className="hover:underline">Models</Link>
          </nav>
          {stub && <span title="NEBIUS_API_KEY not set: deterministic canned outputs" className="ml-auto rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800">stub mode</span>}
        </header>
        <main className="mx-auto max-w-[1700px] px-4 py-6 sm:px-6">{children}</main>
        <footer className="mx-auto max-w-[1700px] px-6 pb-8 text-sm text-stone-500">{DISCLAIMER}</footer>
      </body>
    </html>
  );
}
