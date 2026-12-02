"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [["/", "Screen"], ["/batch", "Batch"], ["/eval", "Eval"], ["/models", "Models"]] as const;

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="flex gap-1.5" aria-label="Main">
      {ITEMS.map(([href, label]) => {
        const on = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`rounded-lg px-4 py-2 font-semibold transition-colors ${on ? "bg-accent-soft text-accent-strong" : "text-muted hover:bg-slate-100 hover:text-ink"}`}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
