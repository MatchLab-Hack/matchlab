import Link from "next/link";
import ModelsSection from "./ModelsSection";

// Kept reachable by URL; the same section lives on /partners ("How MatchLab is built").
export default function ModelsPage() {
  return (
    <div className="fade-up flex flex-col gap-8 pt-4">
      <div>
        <h1 className="text-[2.4rem] font-semibold leading-tight">Models and architecture.</h1>
        <p className="mt-3 max-w-[62rem] text-[1.15rem] leading-relaxed text-muted">Open models run on Nebius Token Factory in the EU. The closed model is disclosed and used as an eval baseline only. Prices marked * are placeholders until verified against the catalog. Also part of <Link href="/how-it-works" className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-current">How MatchLab is built</Link>.</p>
      </div>
      <ModelsSection />
    </div>
  );
}
