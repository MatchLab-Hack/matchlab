// /pitch runtime: navigation, living light, kinetic words, counters, orbs and the eval board.
// Ported from the static backup deck (pitch/deck/deck.js). Everything is scoped to the route root and removed on unmount.
import { FAMILY_COLOR as EVAL_FAMILY_COLOR, NEMOTRON_SHADES } from "@/app/eval/palette";

// Pitch look: graphite and one blue accent, no orange and no green, so the clay and teal families read as slate and grey here.
const FAMILY_COLOR = { ...EVAL_FAMILY_COLOR, claude: "#7790a2", "gpt-oss": "#9aa1ae" };

// TREC CT 2022, 300 pairs, macro-F1, fair protocol (same prompt and schema for every model): public/eval/bench.json.
// Colours: app/eval/palette.ts. Open weights = filled dot, closed = hollow ring, the live model = larger dot with an ink ring.
const EVAL = [
  { name: "Nemotron Super 120B", note: "demo", f1: 0.729, cost: "$0.0017", c: NEMOTRON_SHADES["super-120b"], hero: true },
  { name: "Claude Opus 5.5", f1: 0.728, cost: "$0.0490", c: FAMILY_COLOR.claude, closed: true },
  { name: "Nemotron 3 Nano 30B", f1: 0.715, cost: "$0.0007", c: NEMOTRON_SHADES.nano },
  { name: "Nemotron 3.5 Super VL", f1: 0.705, cost: "$0.0016", c: NEMOTRON_SHADES["super-vl"] },
  { name: "Claude Sonnet 5.5", f1: 0.701, cost: "$0.0206", c: FAMILY_COLOR.claude, closed: true },
  { name: "Nemotron 3 Ultra 550B", f1: 0.648, cost: "$0.0124", c: NEMOTRON_SHADES.ultra },
  { name: "DeepSeek V4.1 Flash", f1: 0.638, cost: "$0.0036", c: FAMILY_COLOR.deepseek },
  { name: "GPT-6.2 Sol Healthcare", f1: 0.635, cost: "$0.0114", c: FAMILY_COLOR.gpt, closed: true },
  { name: "gpt-oss-120b", f1: 0.628, cost: "$0.0015", c: FAMILY_COLOR["gpt-oss"] },
  { name: "GPT-6.2 Sol", f1: 0.622, cost: "$0.0114", c: FAMILY_COLOR.gpt, closed: true },
  { name: "No model", note: "BM25", f1: 0.403, cost: "$0", c: FAMILY_COLOR.none },
] as { name: string; note?: string; f1: number; cost: string; c: string; hero?: boolean; closed?: boolean }[];
const CLOSED_NOTE = "● open weights   ○ closed, comparison only, never in the product. Same prompt and schema for every model, thinking off where it applies.";

// Real result from the live agent chat (demo patient 3, production, 2026-12-02): 6 trials, ranked.
const TRIALS = [
  { nct: "NCT00007150", t: "Treatment of Hemochromatosis", v: "eli", vt: "eligible" },
  { nct: "NCT01541813", t: "Rare Iron Overloads", v: "exc", vt: "excluded" },
  { nct: "NCT00361777", t: "Screening Tests for Cushing's", v: "nrel", vt: "not relevant" },
  { nct: "NCT01441141", t: "Pain Severity in Sickle Cell", v: "nrel", vt: "not relevant" },
  { nct: "NCT03926832", t: "Sleep Apnea in Sarcoidosis", v: "nrel", vt: "not relevant" },
  { nct: "NCT00224081", t: "DRIVE: IV Iron, High Ferritin", v: "nrel", vt: "not relevant" },
];

type Blob = [number, number, number, number];
const LIGHT: Record<string, { A: Blob; B: Blob; C: Blob; D: Blob; wash: number }> = {
  hook: { A: [1560, 1120, 1.0, 0.9], B: [260, 980, 1.0, 0.9], C: [960, 160, 0.9, 0.9], D: [1850, -80, 0.8, 0.5], wash: 0 },
  left: { A: [1760, 900, 1.0, 0.85], B: [80, 1060, 0.9, 0.8], C: [640, 260, 1.0, 0.85], D: [1900, 1180, 0.9, 0.6], wash: 0 },
  right: { A: [140, 860, 1.0, 0.85], B: [1840, 1060, 0.9, 0.8], C: [1300, 240, 1.0, 0.85], D: [20, 1180, 0.9, 0.6], wash: 0 },
  center: { A: [960, 1260, 1.2, 0.8], B: [120, 300, 0.9, 0.7], C: [960, 420, 1.1, 0.8], D: [1820, 120, 0.8, 0.45], wash: 0 },
  blue: { A: [960, 1220, 1.3, 1], B: [180, 160, 1.0, 0.8], C: [1600, 60, 0.7, 0.35], D: [960, 1150, 1.1, 0.9], wash: 1 },
  lockup: { A: [960, 1300, 1.3, 0.7], B: [200, 1000, 0.9, 0.6], C: [960, 470, 1.2, 1], D: [1800, 1200, 0.8, 0.4], wash: 0 },
};

export function initDeck(root: HTMLElement): () => void {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const stage = q("#stage");
  const slides = [...root.querySelectorAll<HTMLElement>(".slide")];
  const notes = q("#notes");
  const hud = q("#hud");
  const bar = q("#bar i");
  const help = q("#help");
  const blobs = { A: q("#bA"), B: q("#bB"), C: q("#bC"), D: q("#bD") };
  let cur = -1;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let raf: number[] = [];
  let alive = true;

  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));
  const clearAll = () => { timers.forEach(clearTimeout); timers = []; raf.forEach(cancelAnimationFrame); raf = []; };

  function fit() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }

  function setLight(name?: string) {
    const p = LIGHT[name ?? ""] ?? LIGHT.center;
    for (const k of ["A", "B", "C", "D"] as const) {
      const [x, y, s, o] = p[k];
      blobs[k].style.transform = `translate(${x}px, ${y}px) scale(${s})`;
      blobs[k].style.opacity = String(o);
    }
    q("#wash").style.opacity = String(p.wash);
  }

  // ---------- kinetic words ----------
  function splitWords(el: HTMLElement) {
    if (el.dataset.split) return;
    el.dataset.split = "1";
    const out: Node[] = [];
    const walk = (node: Node, punch: boolean) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          (n.textContent ?? "").split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { out.push(document.createTextNode(" ")); return; }
            const s = document.createElement("span");
            s.className = "w" + (punch ? " p" : "");
            s.textContent = part;
            out.push(s);
          });
        } else if (n.nodeType === 1) {
          walk(n, punch || (n as Element).tagName === "EM");
        }
      }
    };
    walk(el, false);
    el.textContent = "";
    out.forEach((n) => el.appendChild(n));
  }

  function centre(kin: HTMLElement, upto: number) {
    const ws = kin.querySelectorAll<HTMLElement>(".w");
    const first = ws[0], last = ws[upto];
    const vis = last.offsetLeft + last.offsetWidth - first.offsetLeft;
    kin.style.transform = `translateX(${(1920 - vis) / 2 - first.offsetLeft}px)`;
  }

  function runKinetic(slide: HTMLElement) {
    slide.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => {
      const ws = [...el.querySelectorAll<HTMLElement>(".w")];
      const isLine = el.classList.contains("kin");
      ws.forEach((w) => w.classList.remove("in"));
      if (reduce) {
        ws.forEach((w) => w.classList.add("in"));
        if (isLine) centre(el, ws.length - 1);
        return;
      }
      const t0 = parseFloat(el.dataset.start || ".2") * 1000;
      const step = parseFloat(el.dataset.step || ".115") * 1000;
      if (isLine) {
        el.style.transition = "none";
        centre(el, 0);
        void el.offsetWidth;
        el.style.transition = "";
      }
      ws.forEach((w, i) => later(() => {
        w.classList.add("in");
        if (isLine) centre(el, i);
      }, t0 + i * step));
    });
  }

  // ---------- counters (fixed-width digit cells so numbers never jitter) ----------
  function fmt(el: HTMLElement, v: number) {
    const dec = parseInt(el.dataset.dec || "0", 10);
    let s = v.toFixed(dec);
    if (!dec && Math.abs(parseFloat(el.dataset.to || "0")) >= 1000) s = Math.round(v).toLocaleString("en-US");
    return (el.dataset.pre || "") + s + (el.dataset.suf || "");
  }
  function paint(el: HTMLElement, str: string) {
    el.classList.add("cells");
    el.innerHTML = [...str].map((c) => `<span class="${/\d/.test(c) ? "d" : ""}">${c === " " ? "&nbsp;" : c}</span>`).join("");
  }
  function runCounters(slide: HTMLElement) {
    slide.querySelectorAll<HTMLElement>(".count").forEach((el) => {
      const to = parseFloat(el.dataset.to || "0");
      if (reduce) { paint(el, fmt(el, to)); return; }
      paint(el, fmt(el, 0));
      const delay = parseFloat(el.dataset.delay || "0") * 1000;
      const dur = parseFloat(el.dataset.dur || "1.4") * 1000;
      later(() => {
        const start = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - start) / dur);
          paint(el, fmt(el, to * (1 - Math.pow(1 - k, 3))));
          if (k < 1) raf.push(requestAnimationFrame(step));
        };
        raf.push(requestAnimationFrame(step));
      }, delay);
    });
  }

  // ---------- builders (run once) ----------
  function buildBoard() {
    const host = q(".bars");
    if (!host || host.childElementCount) return;
    const max = 0.84;
    EVAL.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "brow" + (r.hero ? " hero" : "") + (r.closed ? " closed" : "");
      const w = (r.f1 / max) * 100;
      row.style.setProperty("--d", (1.6 + i * 0.08).toFixed(2) + "s");
      row.style.setProperty("--c", r.c);
      row.innerHTML = `<div class="bn"><i class="dot"></i>${r.name}${r.note ? ` <small>${r.note}</small>` : ""}</div>` +
        `<div class="bt"><div class="bf" style="width:${w}%"></div><div class="bv" style="left:${w}%">.${Math.round(r.f1 * 1000)}</div></div>` +
        `<div class="bc">${r.cost}</div>`;
      host.appendChild(row);
    });
    q("#closedNote").textContent = CLOSED_NOTE;
  }

  function buildRibbons() {
    const svg = q(".ribbons");
    if (!svg || svg.childElementCount) return;
    const ns = "http://www.w3.org/2000/svg";
    for (let i = 0; i < 18; i++) {
      const p = document.createElementNS(ns, "path");
      const x0 = -200 + i * 70, y0 = 1180;
      const x1 = 400 + i * 60, y1 = 700 - i * 18;
      const x2 = 1100 + i * 40, y2 = 900 - i * 34;
      const x3 = 2100, y3 = 120 + i * 26;
      p.setAttribute("d", `M${x0} ${y0} C${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`);
      p.setAttribute("pathLength", "1");
      p.setAttribute("stroke-width", (1.2 + (i % 5) * 0.9).toFixed(1));
      p.style.setProperty("--d", (0.3 + i * 0.06).toFixed(2) + "s");
      svg.appendChild(p);
    }
  }

  function buildArena() {
    const host = q(".trials");
    if (!host || host.childElementCount) return;
    const links = q(".links");
    const swarm = q(".swarm");
    const ns = "http://www.w3.org/2000/svg";
    const ox = 675, oy = 585; // orchestrator centre
    TRIALS.forEach((t, i) => {
      const top = 340 + i * 82;
      const cy = top + 36;
      const el = document.createElement("div");
      el.className = `trial a left ${t.v}`;
      el.style.top = top + "px";
      el.style.setProperty("--d", (1.6 + i * 0.07).toFixed(2) + "s");
      el.style.setProperty("--v", (3.6 + i * 0.12).toFixed(2) + "s");
      el.innerHTML = `<span class="vd"></span><span class="nct">${t.nct}</span><span class="tt">${t.t}</span><span class="vt">${t.vt}</span>`;
      host.appendChild(el);
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", `M${ox + 110} ${oy} C${ox + 330} ${oy} ${1120} ${cy} ${1290} ${cy}`);
      path.setAttribute("pathLength", "1");
      path.style.setProperty("--d", (2.0 + i * 0.07).toFixed(2) + "s");
      links.appendChild(path);
      const o = document.createElement("div");
      o.className = "sorb";
      o.innerHTML = "<i></i>";
      o.style.setProperty("--tx", 1307 - ox + "px");
      o.style.setProperty("--ty", cy - oy + "px");
      o.style.setProperty("--d", (2.3 + i * 0.12).toFixed(2) + "s");
      swarm.appendChild(o);
    });
  }

  // ---------- navigation ----------
  function show(n: number) {
    n = Math.max(0, Math.min(slides.length - 1, n));
    if (n === cur) return;
    clearAll();
    const prev = slides[cur];
    if (prev) {
      prev.classList.add("leaving");
      later(() => prev.classList.remove("on", "leaving"), reduce ? 0 : 360);
    }
    cur = n;
    const s = slides[n];
    s.classList.remove("on", "leaving");
    setLight(s.dataset.light);
    notes.textContent = s.dataset.n || "";
    hud.textContent = `${n + 1} / ${slides.length} · ${s.dataset.label || ""}`;
    bar.style.width = ((n + 1) / slides.length) * 100 + "%";
    history.replaceState(history.state, "", "#" + (n + 1));
    const enter = () => {
      void s.offsetWidth;
      s.classList.add("on");
      runKinetic(s);
      runCounters(s);
    };
    if (prev && !reduce) later(enter, 180); else enter();
  }

  function hashSlide() {
    const h = parseInt(location.hash.slice(1), 10);
    return Number.isFinite(h) ? h - 1 : null;
  }

  function start() {
    if (!alive) return;
    slides.forEach((s) => s.querySelectorAll<HTMLElement>("[data-k]").forEach(splitWords));
    buildBoard();
    buildRibbons();
    buildArena();
    fit();
    show(hashSlide() ?? 0);
    help.classList.add("show");
    later(() => help.classList.remove("show"), 3500);
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (["ArrowRight", "PageDown", " ", "Enter", "ArrowDown"].includes(k)) {
      if (k === "Enter" && (e.target as Element)?.closest?.("a")) return; // keyboard users can still follow links
      e.preventDefault(); show(cur + 1);
    } else if (["ArrowLeft", "PageUp", "Backspace", "ArrowUp"].includes(k)) { e.preventDefault(); show(cur - 1); }
    else if (k === "Home") show(0);
    else if (k === "End") show(slides.length - 1);
    else if (k === "n" || k === "N") notes.classList.toggle("show");
    else if (k === "f" || k === "F") {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.().catch(() => {});
    } else if (k === "r" || k === "R") { const c = cur; cur = -1; show(c); }
    else if (k === "?" || k === "h" || k === "H") help.classList.toggle("show");
  };
  const onClick = (e: MouseEvent) => {
    const t = e.target as Element;
    if (t.closest("a, #notes")) return;
    show(e.clientX > innerWidth / 3 ? cur + 1 : cur - 1);
  };
  const onHash = () => { const h = hashSlide(); if (h !== null) show(h); };

  addEventListener("resize", fit);
  addEventListener("keydown", onKey);
  root.addEventListener("click", onClick);
  addEventListener("hashchange", onHash);
  const prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = "hidden";
  fit();

  // Words are measured for centring, so wait for the real fonts (never longer than 2.5 s).
  const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, new Promise((r) => setTimeout(r, 2500))]).catch(() => {}).then(start);

  return () => {
    alive = false;
    clearAll();
    removeEventListener("resize", fit);
    removeEventListener("keydown", onKey);
    root.removeEventListener("click", onClick);
    removeEventListener("hashchange", onHash);
    document.documentElement.style.overflow = prevOverflow;
  };
}
