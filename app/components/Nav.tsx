"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [["/", "Screen"], ["/batch", "Batch"], ["/sponsor", "Sponsor"], ["/eval", "Eval"], ["/models", "Models"]] as const;

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="flex gap-1 rounded-xl bg-ink/[0.04] p-1" aria-label="Main">
      {ITEMS.map(([href, label]) => {
        const on = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`press rounded-lg px-4 py-1.5 text-[0.95rem] font-medium ${on ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
