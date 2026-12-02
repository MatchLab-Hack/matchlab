// Real-time screen recording of the live MatchLab /agent flow (Playwright recordVideo).
// Usage: node record.mjs <outDir> [url]
// Writes <outDir>/raw.webm and <outDir>/marks.json (event times in seconds since recording start).
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const outDir = process.argv[2];
const url = process.argv[3] || "https://matchlab-app.pages.dev/agent";
const LETTER = "/Users/batu/.firstmate-secondmate-hackathon/data/hh-video/gen/anna-letter.png";
const QUESTION = "Why is NCT01492296 the best match for her?";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.REC_CHROME || "/Users/batu/Library/Caches/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-mac-arm64/chrome-headless-shell",
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  recordVideo: { dir: outDir, size: { width: 1920, height: 1080 } },
});
// Visible cursor: a DOM arrow that follows real mouse events (Playwright does not paint the OS cursor).
await context.addInitScript(() => {
  const install = () => {
    if (document.getElementById("__rec_cursor")) return;
    const c = document.createElement("div");
    c.id = "__rec_cursor";
    c.innerHTML = '<svg viewBox="0 0 76 76" width="30" height="30"><path d="M6 4.5 L66 30 Q71 32.5 66 35 L39.5 41.5 L33 67 Q30.5 72 28 67 Z" fill="#fff" stroke="#101828" stroke-width="4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", transform: "translate(960px,600px)", filter: "drop-shadow(0 3px 6px rgba(16,24,40,.3))", transition: "transform 16ms linear" });
    document.documentElement.appendChild(c);
    const r = document.createElement("div");
    Object.assign(r.style, { position: "fixed", left: "-27px", top: "-27px", width: "54px", height: "54px", borderRadius: "50%", border: "3px solid rgba(34,87,214,.7)", zIndex: 2147483646, pointerEvents: "none", opacity: "0" });
    document.documentElement.appendChild(r);
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; }, true);
    addEventListener("mousedown", (e) => {
      r.animate([{ transform: `translate(${e.clientX}px,${e.clientY}px) scale(.4)`, opacity: .9 }, { transform: `translate(${e.clientX}px,${e.clientY}px) scale(1.3)`, opacity: 0 }], { duration: 500, easing: "ease-out" });
    }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", install); else install();
});

const page = await context.newPage();
const t0 = Date.now();
const marks = {};
const mark = (k) => { marks[k] = (Date.now() - t0) / 1000; console.log(k, marks[k].toFixed(2)); };
const boxes = {};
const keep = async (k, loc) => { try { const b = await loc.boundingBox(); if (b) boxes[k] = { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; } catch {} };
const glide = async (loc) => {
  const b = await loc.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y, { steps: 28 });
  await page.waitForTimeout(150);
  return { x, y };
};

await page.goto(url, { waitUntil: "networkidle" });
await page.mouse.move(1100, 640);
await page.waitForTimeout(1500);
mark("ready");

// 1 attach the doctor's letter
const attach = page.getByRole("button", { name: /Attach a photo or PDF|Upload photo or PDF/ }).first();
await keep("attach", attach);
await glide(attach);
const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
mark("attach");
await chooser.setFiles(LETTER);
await page.getByText(/Read by Nemotron/).first().waitFor({ timeout: 60000 });
mark("read");
await keep("summary", page.getByText(/Read by Nemotron/).first());
await page.waitForTimeout(1800);

// 2 screen
const screen = page.getByRole("button", { name: /Screen this patient/ }).first();
await glide(screen);
await screen.click();
mark("screen");
await page.waitForTimeout(1200);
await keep("thinking", page.getByText(/Thinking/).first());
await page.getByText(/Worked for/).first().waitFor({ timeout: 120000 });
mark("result");
await keep("worked", page.getByText(/Worked for/).first());
await keep("table", page.getByText(/Likely eligible/).first());
await page.waitForTimeout(2500);

// 3 typed follow-up
const box = page.getByRole("textbox", { name: /Message/ }).first();
await glide(box);
await box.click();
mark("typeStart");
await page.keyboard.type(QUESTION, { delay: 55 });
mark("typeEnd");
await page.waitForTimeout(400);
await page.keyboard.press("Enter");
mark("ask");
await page.getByText(/Grounded in/).last().waitFor({ timeout: 90000 });
await page.waitForFunction(() => document.querySelectorAll("*").length > 0);
mark("answer");
await keep("input", box);
await keep("answerFoot", page.getByText(/Grounded in/).last());
await page.waitForTimeout(3500);
mark("end");

const video = page.video();
await context.close();
await browser.close();
const vp = await video.path();
fs.renameSync(vp, path.join(outDir, "raw.webm"));
fs.writeFileSync(path.join(outDir, "marks.json"), JSON.stringify({ ...marks, boxes }, null, 2));
console.log("saved", path.join(outDir, "raw.webm"));
