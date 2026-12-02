/** Bot review sheet (all MatchLab agent roles x states, light and dark, plus comparison bots): npx tsx scripts/render-bot-sheet.tsx out.html */
import { Fragment } from "react";
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticBot } from "../app/components/agent-bot/BotSvg";
import { accessoriesFor } from "../app/components/agent-bot/tokens";

const roles = [
  { name: "Orchestrator (Nemotron)", family: "nemotron", acc: accessoriesFor("orchestrator") },
  { name: "Triage specialist", family: "lightningTriage", acc: accessoriesFor("triage") },
  { name: "Eligibility judge", family: "lightningJudge", acc: accessoriesFor("judge") },
  { name: "Nemotron check", family: "nemotron", acc: [] },
] as const;
const states = [
  { label: "idle", state: "idle" },
  { label: "thinking", state: "thinking" },
  { label: "done · eligible", state: "done", tone: "eligible" },
  { label: "done · excluded", state: "done", tone: "excluded" },
  { label: "disagree · unclear", state: "disagree" },
] as const;

function Grid({ dark }: { dark: boolean }) {
  return (
    <section style={{ background: dark ? "#1a1614" : "#f5f6f1", color: dark ? "#e9e6df" : "#1a1614", padding: "28px 32px", borderRadius: 14 }}>
      <div style={{ fontSize: 13, opacity: 0.6, marginBottom: 14 }}>{dark ? "On the dark trace card" : "On light paper"}</div>
      <div style={{ display: "grid", gridTemplateColumns: `220px repeat(${states.length}, 1fr)`, gap: 10, alignItems: "center" }}>
        <span />
        {states.map((s) => <span key={s.label} style={{ fontSize: 13, opacity: 0.7, textAlign: "center" }}>{s.label}</span>)}
        {roles.map((r) => (
          <Fragment key={r.name}>
            <span style={{ fontSize: 15, fontWeight: 500 }}>{r.name}</span>
            {states.map((s) => (
              <span key={r.name + s.label} style={{ display: "flex", justifyContent: "center" }}>
                <StaticBot size={120} family={r.family} accessories={[...r.acc]} state={s.state} tone={"tone" in s ? s.tone : undefined} seed={r.name + s.label} />
              </span>
            ))}
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function Comparison() {
  return (
    <section style={{ background: "#f5f6f1", padding: "20px 32px", borderRadius: 14, display: "flex", gap: 28, alignItems: "center" }}>
      <span style={{ fontSize: 13, opacity: 0.6 }}>Comparison bots on /eval (unchanged)</span>
      {(["claude", "gpt", "deepseek"] as const).map((f) => <StaticBot key={f} size={72} family={f} seed={f} />)}
      <span style={{ fontSize: 13, opacity: 0.6, marginLeft: "auto" }}>Small sizes:</span>
      {[28, 40, 96].map((s) => <StaticBot key={s} size={s} family="nemotron" accessories={[...accessoriesFor("orchestrator")]} seed={s} />)}
      {[28, 40].map((s) => <StaticBot key={"t" + s} size={s} family="lightningTriage" accessories={[...accessoriesFor("triage")]} seed={"t" + s} />)}
      {[28, 40].map((s) => <StaticBot key={"j" + s} size={s} family="lightningJudge" accessories={[...accessoriesFor("judge")]} seed={"j" + s} />)}
    </section>
  );
}

const body = renderToStaticMarkup(
  <main style={{ fontFamily: "Helvetica, Arial, sans-serif", padding: 32, display: "flex", flexDirection: "column", gap: 18, background: "#ffffff", width: 1536 }}>
    <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: "#1a1614" }}>MatchLab agent bots: white glass orbs (thinking-orb shape) · accessories carry the role · badges carry the verdict</h1>
    <Grid dark={false} />
    <Grid dark />
    <Comparison />
  </main>,
);
writeFileSync(process.argv[2], `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>${body}</body></html>`);
