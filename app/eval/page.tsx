import fs from "fs";
import path from "path";
import type { EvalReport } from "@/eval/types";

export const dynamic = "force-dynamic";

function load(): EvalReport | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "public/eval/latest.json"), "utf8"));
  } catch {
    return null;
  }
}

export default function EvalPage() {
  const r = load();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Eval results</h1>
      {!r ? <p className="text-stone-500">No eval run yet. Run <code>npm run eval</code>.</p> : (
        <>
          <p className="text-stone-600">Dataset <code>{r.dataset}</code> ({r.rows} rows, {r.runs} run(s)), task <code>{r.task}</code>, {r.timestamp}{r.stub && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-sm text-amber-800">stub mode: numbers are not real</span>}</p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-base">
              <thead><tr className="border-b border-stone-300"><th className="p-2">Model</th><th className="p-2">Accuracy</th><th className="p-2">Mean ms</th><th className="p-2">p95 ms</th><th className="p-2">Mean tokens</th><th className="p-2">$/request</th><th className="p-2">Errors</th></tr></thead>
              <tbody>
                {r.results.map((m) => (
                  <tr key={m.model} className="border-b border-stone-200">
                    <td className="p-2"><code>{m.model}</code></td>
                    <td className="p-2">{(m.accuracy * 100).toFixed(1)}%</td>
                    <td className="p-2">{m.meanLatencyMs.toFixed(0)}</td>
                    <td className="p-2">{m.p95LatencyMs.toFixed(0)}</td>
                    <td className="p-2">{m.meanTokens.toFixed(0)}</td>
                    <td className="p-2">${m.costPerRequestUsd.toFixed(6)}</td>
                    <td className="p-2">{m.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
