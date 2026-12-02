"use client";
import { usePathname } from "next/navigation";

// The landing page at "/" brings its own header and footer; every other route keeps the app chrome.
export default function AppChrome({ header, footer, children }: { header: React.ReactNode; footer: React.ReactNode; children: React.ReactNode }) {
  if (usePathname() === "/") return <>{children}</>;
  return (
    <>
      {header}
      {/* flex-1 keeps the footer at the bottom of the viewport on short pages (body is a flex column). */}
      <main className="mx-auto w-full max-w-[1760px] flex-1 px-4 pb-12 pt-6 sm:px-10">{children}</main>
      {footer}
    </>
  );
}
