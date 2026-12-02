"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

// One main path: the agent is the app. /screen (classic view) and /models stay reachable by URL, not in the nav.
const ITEMS = [["/agent", "Agent"], ["/batch", "Batch"], ["/sponsor", "Sponsor"], ["/eval", "Eval"], ["/partners", "How it's built"]] as const;

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="flex items-center gap-0.5" aria-label="Main">
      {ITEMS.map(([href, label]) => {
        const on = path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`press shrink-0 whitespace-nowrap rounded-lg px-2.5 py-2 text-[0.85rem] sm:px-3.5 font-medium ${on ? "bg-ink/[0.07] text-ink" : "text-muted hover:text-ink"}`}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
