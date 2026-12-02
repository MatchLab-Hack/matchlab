import "./globals.css";
import Link from "next/link";
import type { Metadata } from "next";
import { isStubMode } from "@/lib/llm";

export const metadata: Metadata = { title: "health-hack", description: "Health hackathon scaffold on Nebius Token Factory" };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const stub = isStubMode();
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="flex flex-wrap items-center gap-4 border-b border-stone-200 bg-white px-6 py-3 text-base">
          <Link href="/" className="font-semibold">health-hack</Link>
          <Link href="/eval" className="text-stone-600 hover:underline">Eval</Link>
          <Link href="/models" className="text-stone-600 hover:underline">Models</Link>
          {stub && <span className="ml-auto rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800">stub mode</span>}
        </header>
        <main className="mx-auto max-w-5xl px-4 py-8 text-lg">{children}</main>
      </body>
    </html>
  );
}
