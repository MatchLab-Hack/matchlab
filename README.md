<p align="center">
  <img src="docs/assets/matchlab-bot.png" width="150" alt="MatchLab orchestrator bot">
</p>

<h1 align="center">MatchLab</h1>

<p align="center"><b>About 80% of clinical trials miss their enrollment target, and study nurses still screen patients by hand.</b><br>
MatchLab reads a patient letter, finds the matching trials and checks every criterion with the evidence quoted.</p>

<p align="center"><b>0.729 macro-F1 (demo configuration): on par with Claude Opus 5.5 at about 1/30 of the cost, $0.0017 per patient.</b></p>

<p align="center">
  <a href="#results"><img src="https://img.shields.io/badge/model-NVIDIA%20Nemotron-1f2937" alt="NVIDIA Nemotron"></a>
  <a href="#partners"><img src="https://img.shields.io/badge/served%20on-Nebius%20Token%20Factory-2563eb" alt="Nebius Token Factory"></a>
  <a href="#results"><img src="https://img.shields.io/badge/macro--F1-0.729-0b3d91" alt="0.729 macro-F1"></a>
  <a href="#results"><img src="https://img.shields.io/badge/cost-%240.0017%20per%20patient-374151" alt="$0.0017 per patient"></a>
  <a href="#quickstart"><img src="https://img.shields.io/badge/tests-151%20passing-1d4ed8" alt="151 tests passing"></a>
</p>

<p align="center">
  <a href="#problem">Problem</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#why-nemotron-35-super-vl">Nemotron</a> ·
  <a href="#results">Results</a> ·
  <a href="#business">Business</a> ·
  <a href="#partners">Partners</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#training">Training</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#responsible-design">Responsible design</a> ·
  <a href="https://matchlab-app.pages.dev"><b>Live demo</b></a>
</p>

<p align="center"><b><a href="https://matchlab-app.pages.dev/agent">Try the live agent</a></b></p>

## Problem

- Every day a drug trial runs late costs its sponsor about $500,000 in lost sales ([Tufts CSDD, 2024](https://pubmed.ncbi.nlm.nih.gov/38773058)).
- Study nurses read patient records by hand against long inclusion and exclusion criteria: 110 minutes for 90 patients and 3 trials in one study ([Beck et al., 2020](https://doi.org/10.1200/CCI.19.00079)).
- European hospitals cannot send patient data to a closed US model API. MatchLab runs on open weights that can move to an EU endpoint or on-prem.

On production, MatchLab screened 50 patients in under 2.5 minutes for 25 cents. The study nurse decides; MatchLab is decision support.

## How it works

```mermaid
flowchart LR
  A["Document or note<br/>letter photo, scan or text"] --> B["PII removed"]
  B --> C["Retrieve trials<br/>Qwen3-Embedding-8B"]
  C --> D["Nemotron agents check<br/>every criterion"]
  D --> E["Answer with evidence<br/>met / violated / unclear"]
```

Nemotron 3.5 Super VL reads and orchestrates, Nemotron Super 120B judges, and specialists advise while Nemotron decides. "Unclear" becomes a follow-up question for the nurse.

## Why Nemotron 3.5 Super VL

- **Reads the documents:** photos and scans of doctor's letters, lab reports and medication lists (also German Arztbriefe on [/de](https://matchlab-app.pages.dev/de)) go straight to Super VL, which writes the English patient summary; PII is scrubbed after it.
- **Orchestrates the agents:** in [/agent](https://matchlab-app.pages.dev/agent) Super VL decides, with function calling at temperature 0, whether to answer the nurse or to screen the patient, then sends the triage and judge agents out per trial.
- **Votes in the best system:** Super VL is one of the voters in the top /eval configuration (0.748 macro-F1).
- **Open weights, EU-ready:** the same agents can move to a dedicated EU endpoint or on-prem, which closed US APIs cannot. Full write-up: [`pitch/nemotron-bounty.md`](pitch/nemotron-bounty.md).

## Results

TREC Clinical Trials 2022, 300 balanced patient-trial pairs from 50 patients, macro-F1, never trained on. n=300, 95% CI about ±5-6 points.

| System | Macro-F1 | Cost per patient |
|---|---:|---:|
| **MatchLab live (Nemotron Super 120B, demo configuration)** | **0.729** | **$0.0017** |
| MatchLab best on /eval: Nemotron Super 120B + Nano + Super VL + our fine-tuned Qwen3-8B, voting (rule chosen on TREC 2021) | 0.748 | $0.0044 |
| Claude Opus 5.5 (closed, comparison only) | 0.728 | $0.049 |
| Claude Sonnet 5.5 (closed, comparison only) | 0.701 | $0.021 |
| GPT-6.2 Sol (closed, comparison only) | 0.622 | $0.011 |
| No model (BM25 keyword match) | 0.403 | $0 |

On par with Claude Opus 5.5 at about 1/30 of the cost, and significantly better than GPT-6.2 Sol. 0.729 is the demo configuration, not calibration-selected. The best open system (0.748 macro-F1, 75.0% accuracy) adds a Qwen3-8B LoRA, fine-tuned on Modal on Nemotron-written TREC 2021 rationales, as a fourth voter; its voting rule was frozen on TREC 2021 before the single 2022 run, and the gap to Opus is inside the confidence interval. Every configuration we tried is on [/eval](https://matchlab-app.pages.dev/eval) and described in [`eval/README.md`](eval/README.md).

## Business

- **Who pays:** the trial sponsor or CRO, **$40 per qualified referral**; screening is free for the hospital site.
- **Why they pay:** poor recruitment is the most common reason randomised trials stop early (37% of discontinued trials, [Speich et al., PLOS Medicine 2022](https://journals.plos.org/plosmedicine/article?id=10.1371/journal.pmed.1003980)); sponsors pay a median $409 per recruited patient today ([Speich et al., 2018](https://edoc.unibas.ch/74331)). At about 3 referrals per enrolment, MatchLab costs a sponsor about $120 per enrolled patient.
- **Margin:** about $0.10 of model cost per qualified referral with the live agent, about 99.8% gross margin on inference.
- Sources, assumptions and plans: [market](pitch/market.md), [pricing](pitch/pricing.md), [competitors](pitch/competitors.md), [go-to-market](pitch/go-to-market.md), [regulation (EU AI Act, MDR, GDPR)](pitch/regulation.md).

## Partners

| Partner | What for |
|---|---|
| NVIDIA Nemotron | The agents: document reading and orchestration (3.5 Super VL), criterion checks (Super 120B) |
| Nebius Token Factory | Serves every Nemotron call (OpenAI-compatible API) |
| Qwen3-Embedding-8B | Trial retrieval, served on Token Factory |
| Anthropic, OpenAI | Comparison baselines (Claude, GPT); OpenAI Realtime voice layer (on, optional; speech only) |
| Cloudflare | Hosting |
| ClinicalTrials.gov, TREC Clinical Trials | Open trial and patient data |

## Try it

| Page | What it shows |
|---|---|
| [/agent](https://matchlab-app.pages.dev/agent) | Ask MatchLab: upload a letter or describe a patient, watch the Nemotron agents screen it live |
| [/batch](https://matchlab-app.pages.dev/batch) | Screen the whole waiting list: all 50 demo patients, shortlist, total cost and time |
| [/de](https://matchlab-app.pages.dev/de) | German doctor's letter (Arztbrief) photo in, English summary and matched trials out |
| [/sponsor](https://matchlab-app.pages.dev/sponsor) | The sponsor side: pick a trial, see which patients qualify, ranked |
| [/eval](https://matchlab-app.pages.dev/eval) | Every model and configuration we ran, with confidence intervals and raw answers to download |

## Training

- **Crew 8B specialist** (Qwen3-8B LoRA, Token Factory): 0.674 macro-F1 vs 0.635 untuned, at about 1/200 of the cost of Claude Opus per patient. Not used in the live verdict.
- **Our 8B fine-tune** (Qwen3-8B LoRA, trained on Modal on 1,927 TREC 2021 pairs with rationales written by Nemotron Super 120B and kept only when they agree with the physician label): 0.643 alone; as the fourth voter next to three Nemotron models it gives the best system on /eval, 0.748 macro-F1.
- **32B specialist** (Qwen3-32B LoRA, trained on Modal, DeepSeek V4.1 Flash teacher with physician-filtered answers, TREC 2021 only): 65.3% on the 300 test pairs vs 64.7% untuned, with 98% valid structured output; details in [`training/specialist/`](training/specialist/).
- Nemotron itself cannot be fine-tuned on Token Factory yet, so Nemotron stays the unmodified orchestrator and judge. Code and logs: [`eval/finetune/`](eval/finetune/).

## Reproduce the numbers

- Test set: [`data/test/trec2022_300.jsonl`](data/test/trec2022_300.jsonl), never used for training or tuning; every choice was made on TREC 2021 and frozen in a commit before the single 2022 run.
- Run: `npm run bench` (needs `NEBIUS_API_KEY`); report in [`public/eval/bench.json`](public/eval/bench.json), per-pair answers in [`public/eval/raw/`](public/eval/raw/).
- Confidence intervals: patient-cluster bootstrap, 1,000 resamples.

## Quickstart

```bash
npm install
cp .env.example .env.local   # then set NEBIUS_API_KEY in .env.local
npm run dev
```

Open http://localhost:3000. `npm test` runs the test suite.

## Team

Batu, Youssef, Ansor Juraev. Built at Accel AI Innovate Berlin, December 2, 2026.

## Responsible design

- PII is removed from text before every model call.
- Document photos are read by Nemotron 3.5 Super VL first, and the summary is scrubbed before matching.
- Decision support only: the physician decides.
- Synthetic and public TREC demo patients only.

## Credits

The agent avatars are [bot-avatars](https://libraries.dev/bots) 0.2.2 by Jakub Antalik ([source](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/bot-avatars)), MIT License.

## Live links

[matchlab-app.pages.dev](https://matchlab-app.pages.dev) · [/agent](https://matchlab-app.pages.dev/agent) · [/eval](https://matchlab-app.pages.dev/eval) · [/pitch](https://matchlab-app.pages.dev/pitch)
