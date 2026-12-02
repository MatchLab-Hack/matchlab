"use client";
import type { Card, ChangeItem, CriterionCardItem } from "@/engine/agent-chat";
import type { Verdict } from "@/engine";
import { ORB, VERDICT_LABEL } from "./tokens";
import { criterionLabel } from "@/app/components/criterion-label";

/** Change rows carry no criterion type, so they speak in outcomes (never a bare "Met" that could be an exclusion). */
const STATUS_WORD = { met: "OK", violated: "Blocking", unclear: "Unclear" } as const;

const STATUS_TINT = { met: ORB.eligible, violated: ORB.excluded, unclear: ORB.unclear } as const;

export function VerdictDot({ v, size = 8 }: { v: Verdict | "unclear"; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: ORB[v] }} />;
}

function VerdictText({ v }: { v: Verdict | "unclear" }) {
  return (
    <span className="inline-flex max-w-full items-baseline gap-2">
      <span className="shrink-0 translate-y-[-1px]"><VerdictDot v={v} /></span>
      <span className="min-w-0">{VERDICT_LABEL[v]}</span>
    </span>
  );
}

function short(nct: string) {
  return nct;
}

/** Grey card with a white header band, like a table bubble. */
function Shell({ title, sub, children }: { title?: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="ac-bubble ac-in max-w-[760px] overflow-hidden">
      {title && (
        <div className="px-[18px] pb-2 pt-[14px]">
          <p className="text-[16px] font-semibold leading-snug text-[var(--ac-ink)]">{title}</p>
          {sub && <p className="mt-0.5 text-[14px] leading-snug text-[var(--ac-sub)]">{sub}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

export function TrialsCard({ rows, onAsk }: { rows: Extract<Card, { type: "trials" }>["rows"]; onAsk: (text: string) => void }) {
  return (
    <Shell>
      <table className="w-full table-fixed border-collapse text-left text-[15px]">
        {/* Phones: narrower # and verdict columns, counts column dropped, so the trial id never collides with the verdict. */}
        <colgroup><col className="w-[34px] sm:w-[44px]" /><col /><col className="w-[128px] sm:w-[184px]" /><col className="hidden w-[96px] sm:table-column" /></colgroup>
        <thead>
          <tr className="bg-[#fafbf7] text-[15px] font-semibold text-[var(--ac-ink)]">
            <th className="py-[11px] pl-[12px] pr-2 font-semibold sm:pl-[18px] sm:pr-3">#</th>
            <th className="py-[11px] pr-3 font-semibold sm:pr-4">Trial</th>
            <th className="py-[11px] pr-3 font-semibold sm:pr-4">Verdict</th>
            <th className="hidden whitespace-nowrap py-[11px] pr-[18px] text-right font-semibold sm:table-cell" title="Criteria that count for the patient / block the patient / need a check">OK/block/?</th>
          </tr>
        </thead>
        <tbody className="tnum">
          {rows.map((r, i) => (
            <tr key={r.nctId} className="cursor-pointer transition-colors duration-150 hover:bg-black/[0.03]" onClick={() => onAsk(`Why is ${r.nctId} ${r.verdict === "eligible" ? "a match" : r.verdict === "excluded" ? "excluded" : "not relevant"}?`)} title={`Ask about ${r.nctId}`}>
              <td className="py-[10px] pl-[12px] pr-2 align-top text-[var(--ac-sub)] sm:pl-[18px] sm:pr-3">{i + 1}</td>
              <td className="min-w-0 py-[10px] pr-3 align-top sm:pr-4">
                <span className="block truncate font-medium text-[var(--ac-ink)]">{short(r.nctId)}</span>
                <span className="block truncate text-[14px] text-[var(--ac-sub)]" title={r.title}>{r.title}</span>
              </td>
              <td className="py-[10px] pr-3 align-top text-[var(--ac-ink)] sm:pr-4"><VerdictText v={r.verdict} /></td>
              <td className="hidden whitespace-nowrap py-[10px] pr-[18px] text-right align-top text-[var(--ac-ink)] sm:table-cell">
                {r.met} <span className="text-[var(--ac-faint)]">/</span> {r.violated} <span className="text-[var(--ac-faint)]">/</span> {r.unclear}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="h-[6px]" />
    </Shell>
  );
}

function CriterionRow({ c }: { c: CriterionCardItem }) {
  return (
    <li className="flex gap-3 border-t border-black/[0.05] px-[18px] py-[11px] first:border-t-0">
      <span className="mt-[3px] inline-flex h-[20px] shrink-0 items-center rounded-full px-2 text-[12px] font-semibold text-white" style={{ background: STATUS_TINT[c.status] }}>{criterionLabel(c.kind, c.status)}</span>
      <div className="min-w-0 text-[15px] leading-[1.5]">
        <p className="text-[var(--ac-ink)]"><span className="text-[13px] font-medium uppercase tracking-[0.04em] text-[var(--ac-faint)]">{c.kind} </span>{c.text}</p>
        {c.evidence && <p className="mt-1 border-l-2 border-black/15 pl-2.5 text-[14px] italic text-[#3b3531]">&ldquo;{c.evidence}&rdquo;</p>}
        {c.status === "unclear" && c.question && <p className="mt-1 text-[14px] font-medium" style={{ color: "#8a5a12" }}>Please check: {c.question}</p>}
      </div>
    </li>
  );
}

export function CriteriaCard({ card }: { card: Extract<Card, { type: "criteria" }> }) {
  return (
    <Shell title={`${card.nctId}`} sub={card.title}>
      <ul className="bg-[#fafbf7]/60 pb-1">{card.items.map((c) => <CriterionRow key={c.index} c={c} />)}</ul>
    </Shell>
  );
}

const LETTERS = "ABCDEFG";

/** One-tap answers: letter chips, last option muted ("Something else..."). */
export function ChoiceCard({ title, options, onPick, disabled }: { title: string; options: { label: string; value: string | null; hint?: string }[]; onPick: (value: string | null) => void; disabled?: boolean }) {
  return (
    <div className="ac-bubble ac-in max-w-[620px] px-[10px] pb-[8px] pt-[14px]">
      <p className="px-[8px] pb-[6px] text-[16px] font-semibold leading-snug text-[var(--ac-ink)]">{title}</p>
      <ul>
        {options.map((o, i) => (
          <li key={i}>
            <button type="button" disabled={disabled} onClick={() => onPick(o.value)} className="ac-option flex w-full items-center gap-3 rounded-[12px] px-[8px] py-[9px] text-left disabled:opacity-60">
              <span className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-[#fafbf7] text-[12px] font-semibold text-[var(--ac-sub)] shadow-[0_0_0_1px_rgb(0_0_0/0.06)]">{LETTERS[i]}</span>
              <span className={`text-[15px] leading-snug ${o.value === null ? "text-[var(--ac-faint)]" : "text-[var(--ac-ink)]"}`}>
                {o.label}
                {o.hint && <span className="block text-[13px] text-[var(--ac-sub)]">{o.hint}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FollowupsCard({ card, onAnswer, disabled }: { card: Extract<Card, { type: "followups" }>; onAnswer: (question: string) => void; disabled?: boolean }) {
  return (
    <ChoiceCard
      title={`Unclear, please check (${card.nctId})`}
      disabled={disabled}
      options={[...card.items.map((x) => ({ label: x.question, value: x.question, hint: x.text.length > 110 ? `${x.text.slice(0, 110)}...` : x.text })), { label: "Something else...", value: null }]}
      onPick={(v) => onAnswer(v ?? "")}
    />
  );
}

function Changes({ changes }: { changes: ChangeItem[] }) {
  if (!changes.length) return <p className="px-[18px] pb-[14px] text-[15px] text-[var(--ac-sub)]">No criterion changed.</p>;
  return (
    <ul className="bg-[#fafbf7]/60 pb-1">
      {changes.slice(0, 6).map((c) => (
        <li key={c.index} className="flex items-start gap-3 border-t border-black/[0.05] px-[18px] py-[10px] text-[15px] leading-[1.5] first:border-t-0">
          <span className="mt-[2px] inline-flex shrink-0 items-center gap-1.5 text-[13px] font-semibold">
            <span style={{ color: STATUS_TINT[c.before as keyof typeof STATUS_TINT] }}>{STATUS_WORD[c.before as keyof typeof STATUS_WORD]}</span>
            <span className="text-[var(--ac-faint)]">&rarr;</span>
            <span style={{ color: STATUS_TINT[c.after as keyof typeof STATUS_TINT] }}>{STATUS_WORD[c.after as keyof typeof STATUS_WORD]}</span>
          </span>
          <span className="min-w-0 text-[var(--ac-ink)]">{c.text}{c.evidence && <span className="mt-0.5 block text-[14px] italic text-[#3b3531]">&ldquo;{c.evidence}&rdquo;</span>}</span>
        </li>
      ))}
    </ul>
  );
}

function VerdictShift({ before, after }: { before: Verdict; after: Verdict }) {
  return (
    <p className="flex flex-wrap items-center gap-2 px-[18px] pb-[10px] text-[15px] text-[var(--ac-ink)]">
      <VerdictText v={before} />
      <span className="text-[var(--ac-faint)]">&rarr;</span>
      <span className="font-semibold"><VerdictText v={after} /></span>
    </p>
  );
}

export function WhatIfCard({ card }: { card: Extract<Card, { type: "whatif" }> }) {
  return (
    <Shell title={`Hypothetical: ${card.change}`} sub={`${card.nctId} · not saved, the real result is unchanged`}>
      <VerdictShift before={card.verdictBefore} after={card.verdictAfter} />
      <Changes changes={card.changes} />
    </Shell>
  );
}

export function RecheckCard({ card }: { card: Extract<Card, { type: "recheck" }> }) {
  return (
    <Shell title={`Re-checked ${card.nctId}`} sub={card.title}>
      <VerdictShift before={card.verdictBefore} after={card.verdictAfter} />
      <Changes changes={card.changes} />
    </Shell>
  );
}

export function SpecialistCard({ card, name, tint }: { card: Extract<Card, { type: "specialist" }>; name: string; tint: string }) {
  return (
    <div className="ac-bubble ac-in max-w-[620px] px-[18px] py-[14px]">
      <p className="flex items-center gap-2 text-[16px] font-semibold text-[var(--ac-ink)]">
        <span className="inline-block h-[10px] w-[10px] rounded-full" style={{ background: tint }} />
        {name} on {card.nctId}
      </p>
      <p className="mt-1.5 text-[15px] text-[var(--ac-ink)]">
        Says <span className="font-semibold">{card.says}</span> · current verdict {VERDICT_LABEL[card.current].toLowerCase()}
      </p>
      <p className="mt-1 text-[15px] leading-[1.5] text-[var(--ac-sub)]">{card.reason}</p>
      <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-[#fafbf7] px-3 py-1 text-[13px] font-semibold" style={{ color: card.agrees ? "#1d1f22" : "#8a5a12" }}>
        <VerdictDot v={card.agrees ? "eligible" : "unclear"} />
        {card.agrees ? "Agrees with MatchLab" : "Disagrees: unclear, please check"}
      </p>
    </div>
  );
}
