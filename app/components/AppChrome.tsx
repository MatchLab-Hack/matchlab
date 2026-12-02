"use client";
import { usePathname } from "next/navigation";

// The landing page at "/" brings its own header and footer; every other route keeps the app chrome.
export default function AppChrome({ header, footer, children }: { header: React.ReactNode; footer: React.ReactNode; children: React.ReactNode }) {
  if (usePathname() === "/") return <>{children}</>;
  return (
    <>
      {header}
      <main className="mx-auto max-w-[1760px] px-10 pb-12 pt-6">{children}</main>
      {footer}
    </>
  );
}
