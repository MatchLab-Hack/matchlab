// Generated from pitch/deck/index.html by to_ts.py, then edited for the /pitch route.
import agent_result_jpg from "./assets/agent-result.jpg";
import agent_jpg from "./assets/agent.jpg";
import chat_png from "./assets/chat.png";
import check_png from "./assets/check.png";
import chip_png from "./assets/chip.png";
import clinicaltrials_gov_svg from "./assets/clinicaltrials-gov.svg";
import coin_png from "./assets/coin.png";
import doc_jpg from "./assets/doc.jpg";
import doc_png from "./assets/doc.png";
import flask_png from "./assets/flask.png";
import nebius_svg from "./assets/nebius.svg";
import nvidia_svg from "./assets/nvidia.svg";
import qwen_svg from "./assets/qwen.svg";
import qr_agent_svg from "./assets/qr-agent.svg";
import result_top_jpg from "./assets/result-top.jpg";
import shield_png from "./assets/shield.png";

const A = {
  agent_result_jpg: agent_result_jpg.src,
  qr_agent_svg: qr_agent_svg.src,
  agent_jpg: agent_jpg.src,
  chat_png: chat_png.src,
  check_png: check_png.src,
  chip_png: chip_png.src,
  clinicaltrials_gov_svg: clinicaltrials_gov_svg.src,
  coin_png: coin_png.src,
  doc_jpg: doc_jpg.src,
  doc_png: doc_png.src,
  flask_png: flask_png.src,
  nebius_svg: nebius_svg.src,
  nvidia_svg: nvidia_svg.src,
  qwen_svg: qwen_svg.src,
  result_top_jpg: result_top_jpg.src,
  shield_png: shield_png.src,
};

export const STAGE_HTML = `<div id="stage" aria-live="polite">

  <!-- living light: never stops drifting, re-routed per slide -->
  <div id="light" aria-hidden="true">
    <div id="wash"></div>
    <div class="blob" id="bB"><i></i></div>
    <div class="blob" id="bA"><i></i></div>
    <div class="blob" id="bD"><i></i></div>
    <div class="blob" id="bC"><i></i></div>
  </div>
  <div class="brandbar" aria-hidden="true"><svg viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2.6"><circle cx="13.5" cy="17" r="7"/><circle cx="20.5" cy="17" r="7" opacity=".55"/></svg>MatchLab<i></i><small>NVIDIA Nemotron</small></div>

  <!-- 1 HOOK -->
  <section class="slide" data-light="hook" data-label="Hook"
    data-n="0:00-0:15 · Hook, one concrete patient (fictional, say so). 'This is Anna, an example patient. She is 58 and has stomach cancer. A trial nearby could have helped her, but her record sat in a scanned letter and nobody screened it. She never heard about it. That is why about 80 percent of trials miss their recruitment target.' MatchLab screens 50 patients in under two and a half minutes for 25 cents, instead of about an hour of manual chart review.' Measured on production: 50 of 50 OK, 145 s, $0.25, 83 eligible matches, 8.7% 'please check' cards. Manual baseline: Beck et al. 2020. TrialGPT (Nat. Commun. 2024) reported 42.6% less screening time. No efficacy claims.">
    <div class="kicker a" style="--d:.1s">MatchLab · clinical trial matching</div>
    <div class="motif m1 a" style="--d:2.2s" aria-hidden="true"><span class="orb og"><i></i></span><span class="orb ob o1"><i></i></span><span class="orb ob o2"><i></i></span><span class="orb ob o3"><i></i></span><span class="orb ob o4"><i></i></span><span class="orb ob o5"><i></i></span></div>
    <div class="kline c" style="top:230px"><span class="kin" data-k data-start=".35">A trial fit her. Nobody screened <em>her record.</em></span></div>
    <div class="pcard gcard a rise" style="--d:1.2s">
      <div class="ex">Example patient · fictional</div>
      <div class="pname"><img class="ic" src="${A.doc_png}" alt="">Anna, 58</div>
      <p>Stomach cancer (gastric adenocarcinoma). Referral letter on file.</p>
      <p class="sub">A gastric cancer trial at a nearby site was recruiting. Her record sat in a scanned letter, and no one had time to check it against pages of criteria.</p>
    </div>
    <div class="hookcol">
      <div class="gpill a pop" style="--d:1.9s"><img class="ic" src="${A.flask_png}" alt=""><span class="num count" data-to="80" data-suf="%" data-delay="2.0"></span><span class="lbl">of trials miss their<br>recruitment target</span></div>
      <div class="gpill tpill a pop" style="--d:2.2s"><img class="ic" src="${A.chip_png}" alt=""><span class="lbl"><b>50 patients screened in under<br>2.5 minutes for 25 cents</b><br>instead of about an hour by hand</span></div>
    </div>
    <div class="src">Anna is a fictional example. ~80% of trials miss their recruitment target: JMIR systematic review 2020, pmc.ncbi.nlm.nih.gov/articles/PMC7673977 (accessed 2026-12-02). Manual screening of 50 patients: about 1 hour (Beck et al. 2020, JCO Clinical Cancer Informatics, doi:10.1200/CCI.19.00079). MatchLab: full 50-patient batch on production, 145 s total, $0.25 ($0.0049 per patient), measured 2026-12-02.</div>
  </section>

  <!-- 2 PROBLEM + COMPANY POTENTIAL -->
  <section class="slide" data-light="left" data-label="Problem and company potential · 20%"
    data-n="0:20-0:45 · Criterion: Problem and company potential (20%). 'This is a study nurse at a hospital trial site. Thousands of trials are recruiting, each with pages of free-text criteria, and her patient records are messy letters and scans. She matches by hand. Sponsors and CROs lose money every day a trial runs late, and they pay for recruitment.' Analyst market sizes disagree: say 'one and a half to almost six billion, depending on the analyst'.">
    <div class="crit a" style="--d:0s"><b></b>Problem and company potential · 20%</div>
    <h2 class="kl"><span data-k data-start=".2">Recruitment is the bottleneck, and someone <em>pays for it.</em></span></h2>
    <div class="stats" style="top:320px">
      <div class="gcard a" style="--d:1.2s"><div class="big count" data-to="80" data-suf="%" data-delay="1.3"></div><p>of trials miss their initial enrollment target and timeline</p></div>
      <div class="gcard a" style="--d:1.35s"><div class="big count" data-to="40" data-pre="$" data-suf="k" data-delay="1.45"></div><p>direct cost per day of a Phase II/III trial, plus ~$500k lost sales per day of delay</p></div>
      <div class="gcard a" style="--d:1.5s"><div class="big">$1.5-5.8B</div><p>patient recruitment services market 2024, depending on the analyst</p></div>
    </div>
    <div class="who" style="top:640px;gap:16px">
      <div class="chip a left" style="--d:1.8s"><img class="ic" src="${A.doc_png}" alt=""><span><b>User</b> · the study nurse at a hospital trial site, screening records by hand against long free-text criteria</span></div>
      <div class="chip a left" style="--d:1.95s"><img class="ic" src="${A.coin_png}" alt=""><span><b>Payer</b> · sponsors and CROs pay per qualified referral; the hospital uses MatchLab free</span></div>
      <div class="chip a left" style="--d:2.1s"><img class="ic" src="${A.shield_png}" alt=""><span><b>Wedge</b> · proven category (Deep 6 AI, acquired by Tempus; Triomics, on-prem in the US); we are Europe-first on open models</span></div>
    </div>
    <div class="src">Enrollment: JMIR 2020, PMC7673977 · Delay cost: Tufts CSDD 2024, PubMed 38773058, csdd.tufts.edu · Market: Exactitude $5.8B, SkyQuest $5.8B, Dataintelo $1.45B (analyst reports, low rigor) · Competitors: public company pages and press · accessed 2026-12-02</div>
  </section>

  <!-- 3 PRODUCT -->
  <section class="slide" data-light="right" data-label="Product and user value · 25%"
    data-n="0:45-1:15 · Criterion: Product and user value (25%, the biggest weight). 'Introducing MatchLab. The nurse takes a photo of a doctor's letter, a lab report or a medication list. Nemotron 3.5 Super VL, our orchestrator agent, reads it into a pseudonymised summary, ranks the open trials and checks every inclusion and exclusion criterion: met, violated or unclear, each with the sentence it is based on. The nurse can talk to the agent about any patient and trial. Unclear is an answer: it becomes the next question to ask the patient. Free for the hospital.'">
    <div class="phase2">
      <div class="crit a" style="--d:0s"><b></b>Product and user value · 25%</div>
      <h2 class="kl narrow"><span data-k data-start=".05" data-step=".02">A photo of the letter in. A reasoned <em>shortlist out.</em></span></h2>
      <div class="feats">
        <div class="chip a left" style="--d:.9s"><img class="ic" src="${A.doc_png}" alt=""><span>Photo, scan or pasted summary</span></div>
        <div class="chip a left" style="--d:1.02s"><img class="ic" src="${A.check_png}" alt=""><span>Every criterion: met, violated, unclear</span></div>
        <div class="chip a left" style="--d:1.14s"><img class="ic" src="${A.flask_png}" alt=""><span>The evidence sentence, quoted</span></div>
        <div class="chip a left" style="--d:1.26s"><img class="ic" src="${A.chat_png}" alt=""><span>Unclear becomes the next question</span></div>
        <div class="chip a left" style="--d:1.38s"><img class="ic" src="${A.coin_png}" alt=""><span>Free for the hospital</span></div>
      </div>
      <div class="stage3d p3">
        <div class="panel3d fall" style="--d:.4s"><img src="${A.agent_result_jpg}" alt="MatchLab agent chat: agents on the left, the screening result in the conversation, the live orb trace on the right"></div>
      </div>
      <div class="tag t-met a pop" style="--d:1.6s"><svg viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>Met</div>
      <div class="tag t-unc a pop" style="--d:1.75s"><svg viewBox="0 0 20 20"><path d="M7.7 7.6a2.4 2.4 0 114 1.8c-.8.6-1.7 1.1-1.7 2.3"/><circle cx="10" cy="14.7" r=".6"/></svg>Unclear</div>
      <div class="tag t-vio a pop" style="--d:1.9s"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15"/></svg>Violated</div>
      <div class="src">Live product, demo patient from TREC CT 2022 (synthetic, no real patient data). Decision support for a human coordinator: not a diagnosis, not a treatment recommendation.</div>
    </div>
  </section>

  <!-- 4 DEMO -->
  <section class="slide" data-light="center" data-label="Demo clarity · 10%"
    data-n="1:15-3:15 · Criterion: Demo clarity (10%). Click 'Live demo' (opens the agent chat in this tab; 'Back to pitch' returns here; if the API is slow use 'safe mode'). (1) Upload the synthetic doctor's letter photo: 'Nemotron 3.5 Super VL reads the scan and writes the pseudonymised summary.' Backup: click an example patient. (2) Screen: 'Retrieval ranks the trials, Nemotron checks every criterion and quotes the evidence.' Point at the live cost counter: under one cent. (3) Open the top trial: met, violated, unclear, each with its sentence; one red flag. (4) Ask MatchLab: 'What is missing to qualify?' 'It answers only from the criteria and the quoted evidence.' Close: 'The coordinator decides. MatchLab shows its reasoning.' If the API is slow: backup recording, or these three screens.">
    <div class="crit a" style="--d:0s"><b></b>Demo clarity · 10%</div>
    <div class="kline c" style="top:150px"><span class="kin" data-k data-start=".2">Live demo: one letter, three <em>clicks.</em></span></div>
    <div class="fan stage3d">
      <div class="fcard f1 a rise" style="--d:1.0s"><div class="step"><b>1</b>Upload the letter</div><div class="shot glass"><img src="${A.doc_jpg}" alt="A doctor's letter read by Nemotron 3.5 Super VL into a patient summary"></div></div>
      <div class="fcard f2 a rise" style="--d:1.2s"><div class="step"><b>2</b>Ranked trials, quoted evidence</div><div class="shot glass"><img src="${A.result_top_jpg}" alt="Result: ranked trials with evidence"></div></div>
      <div class="fcard f3 a rise" style="--d:1.4s"><div class="step"><b>3</b>Ask the agent</div><div class="shot glass"><img src="${A.agent_jpg}" alt="Agent chat answer with the quoted evidence and the live trace"></div></div>
    </div>
    <a class="urlpill livebtn a pop" style="--d:2.0s" href="/agent?from=pitch"><i class="live"></i>Live demo<span class="arr">→</span><div class="ripple r4"></div></a>
    <a class="safelink a" style="--d:2.4s" href="/agent?from=pitch&amp;demo=safe">safe mode (cached answers)</a>
    <div class="qr qdemo a pop" style="--d:2.6s"><img src="${A.qr_agent_svg}" alt="QR code: matchlab-app.pages.dev/agent"><span>Try it yourself</span></div>
    <svg class="cursor c4" viewBox="0 0 76 76" aria-hidden="true"><path d="M6 4.5 L66 30 Q71 32.5 66 35 L39.5 41.5 L33 67 Q30.5 72 28 67 Z"/></svg>
    <div class="src">All demo data is synthetic or from the public TREC CT 2022 benchmark. Example buttons, live cost counter and a backup screen recording are ready.</div>
  </section>

  <!-- 5 TECH -->
  <section class="slide" data-light="left" data-label="Technical execution and Token Factory use · 20%"
    data-n="3:15-3:40 · Criterion: Technical execution and Token Factory use (20%). 'Super VL reads and orchestrates, Super judges. Nemotron 3.5 Super VL reads the document with its vision, plans the screening and talks to the nurse in the agent chat. Qwen3 Embedding ranks the trials. Nemotron Super judges every trial in parallel and breaks it down criterion by criterion with the quoted evidence. All on Nebius Token Factory: json_schema output, temperature 0, retries with a fallback model, a response cache.' Green orb = Super VL orchestrator, small orbs = parallel Super checks, green / red / grey = eligible / excluded / not relevant, amber = needs a check. gpt-oss-120b, Claude and GPT are eval comparisons only, never in the product path.">
    <div class="crit a" style="--d:0s"><b></b>Technical execution and Token Factory use · 20%</div>
    <h2 class="kl"><span data-k data-start=".2">Super VL reads and orchestrates. Super <em>judges.</em></span></h2>
    <div class="arena">
      <svg class="links" viewBox="0 0 1920 1080" aria-hidden="true"></svg>
      <div class="docin gcard a left" style="--d:.9s"><img class="ic big" src="${A.doc_png}" alt=""><b>Letter, lab report<br>or medication list</b><span>photo, scan or text</span></div>
      <svg class="docarrow a" style="--d:1.1s" viewBox="0 0 120 40" aria-hidden="true"><path pathLength="1" d="M4 20 H104 M92 9 L108 20 L92 31"/></svg>
      <div class="orb boss a pop" style="--d:1.2s"><i></i></div>
      <div class="bosslbl a" style="--d:1.4s"><small>Orchestrator</small><b>Nemotron 3.5 Super VL</b><span>reads the document, plans the screening, sends out the checks and talks to the nurse</span></div>
      <div class="trialshead a" style="--d:1.5s">Trials ranked by <b>Qwen3-Embedding-8B</b></div>
      <div class="trials"></div>
      <div class="swarm" aria-hidden="true"></div>
      <div class="legend a" style="--d:2.2s"><span class="orb sm"><i></i></span><span><b>Nemotron Super</b> judges every trial in parallel, verdicts flow back</span></div>
    </div>
    <div class="rel">
      <div class="mini a" style="--d:2.5s">json_schema outputs</div>
      <div class="mini a" style="--d:2.58s">temperature 0</div>
      <div class="mini a" style="--d:2.66s">retries + fallback model</div>
      <div class="mini hl a" style="--d:2.74s">letter photos: 90% identical verdicts</div>
      <div class="mini a" style="--d:2.82s">personal data removed first</div>
    </div>
    <div class="logobar a" style="--d:3.0s">
      <span class="lbh">Built on open models and open data</span>
      <!-- Official logo files, unmodified; sources and terms in app/pitch/assets/LOGO-SOURCES.md. Nominative use only. -->
      <span class="lg"><span class="mono" role="img" aria-label="NVIDIA" style="--logo:url(${A.nvidia_svg})"></span><small>Nemotron</small></span>
      <span class="lg"><img src="${A.nebius_svg}" alt="Nebius" width="131" height="36" style="height:24px"><small>Token Factory</small></span>
      <span class="lg"><span class="mono" role="img" aria-label="Qwen" style="--logo:url(${A.qwen_svg})"></span><small>Qwen3 Embedding</small></span>
      <span class="lg"><img src="${A.clinicaltrials_gov_svg}" alt="ClinicalTrials.gov" width="251" height="38" style="height:26px"><small>API</small></span>
      <span class="lg"><b class="trec">TREC</b><small>CT 2022</small></span>
    </div>
  </section>

  <!-- 6 ADVANTAGE -->
  <section class="slide dark" data-light="blue" data-label="Measurable model advantage · 20%"
    data-n="3:40-4:15 · Criterion: Measurable model advantage (20%). 'We measured on TREC Clinical Trials 2022: 300 patient-trial pairs from 50 patients we never trained or tuned on. Nemotron is on par with Claude Opus 5.5 at 1/30 of the cost, and significantly better than GPT-6.2 Sol. Our demo configuration, Nemotron Super with thinking off, reaches 0.729 macro-F1 against 0.403 with no model, at under a fifth of a cent per patient and under a second. And it is open weights we can run in the EU or on-prem.' Honest: say 'on par', never 'better than Claude' (Super 120B +.001, Super VL -.038 vs Opus, neither significant). .729 is the demo configuration, NOT calibration-selected (strict selection on TREC 2021 would pick Super VL thinking-on, .691 on test); all configs tried are on /eval. Same prompt and schema for every model. If asked about documents: 20 patients as letter photos through Super VL gave 90% identical verdicts (F1 .704 vs .706 from text). Full table, confidence intervals and raw data: /eval.">
    <svg class="ribbons" viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true"></svg>
    <div class="crit a light" style="--d:0s"><b></b>Measurable model advantage · 20%</div>
    <h2 class="kl white"><span data-k data-start=".2">Measured on 300 pairs we never <em>trained on.</em></span></h2>
    <div class="adv">
      <div class="advl">
        <div class="ppill a slide-in" style="--d:1.0s"><span class="num count" data-to="81" data-pre="+" data-suf="%" data-delay="1.2" data-dur="1.6"></span><span class="lbl">macro-F1 vs no model<br><b>.729</b> vs <b>.403</b><br><small>demo configuration</small></span></div>
        <div class="prow">
          <div class="spill a pop" style="--d:1.9s"><span class="count" data-to="0.0017" data-dec="4" data-pre="$" data-delay="2.0"></span><small>per patient</small></div>
          <div class="spill a pop" style="--d:2.05s"><span class="count" data-to="0.7" data-dec="1" data-suf=" s" data-delay="2.15"></span><small>median latency</small></div>
        </div>
        <div class="calib a" style="--d:2.4s"><b>On par with Claude Opus 5.5 at 1/30 of the cost</b> (n = 300, 95% CI ±5-6 pts; details and all configs tried on <a href="/eval">/eval</a>), and significantly better than GPT-6.2 Sol. Open weights, EU or on-prem.</div>
      </div>
      <div class="board glass a rise" style="--d:1.3s">
        <div class="bh"><span>TREC CT 2022 · macro-F1</span><span>$ / patient</span></div>
        <div class="bars"></div>
        <p class="bnote" id="closedNote"></p>
      </div>
    </div>
    <div class="src">TREC Clinical Trials 2022, 300 balanced pairs (100 eligible, 100 excluded, 100 not relevant), 50 patients, never trained or tuned on. Same prompt and schema for every model. Nemotron Super 120B, thinking off = demo configuration, not calibration-selected; 95% CI .675-.787 (patient-cluster bootstrap). Vs Claude Opus 5.5: Super 120B +.001, Super VL -.038, neither significant. Details and all configurations tried on /eval. Context only, different setup: TrialGPT (Nat. Commun. 2024). Full table and raw data: matchlab-app.pages.dev/eval</div>
  </section>

  <!-- 10 RESPONSIBLE -->
  <section class="slide" data-light="left" data-label="Responsible design · 5%"
    data-n="4:40-4:45 · Criterion: Responsible design (5%). 'Personal data is removed from patient text before every model call. Document photos are read by Nemotron 3.5 Super VL first, and the extracted summary is scrubbed before matching. There is no database: demo patients are synthetic or public TREC cases. Unclear instead of guessing. Decision support only: the physician decides.' Do not say 'nothing stored' or 'zero data retention'.">
    <div class="crit a" style="--d:0s"><b></b>Responsible design · 5%</div>
    <h2 class="kl"><span data-k data-start=".15">Decision support, safe <em>by default.</em></span></h2>
    <div class="resp">
      <div class="rgrid">
        <div class="chip a pop" style="--d:.9s"><img class="ic" src="${A.shield_png}" alt=""><span>Personal data is removed from patient text before every model call</span></div>
        <div class="chip a pop" style="--d:1.02s"><img class="ic" src="${A.doc_png}" alt=""><span>Document photos are read by Nemotron 3.5 Super VL first; the summary is scrubbed before matching</span></div>
        <div class="chip a pop" style="--d:1.14s"><img class="ic" src="${A.chat_png}" alt=""><span>"Unclear" instead of guessing, with the next question to ask</span></div>
        <div class="chip a pop" style="--d:1.26s"><img class="ic" src="${A.check_png}" alt=""><span>Decision support only. The physician decides.</span></div>
        <div class="chip a pop" style="--d:1.38s"><img class="ic" src="${A.chip_png}" alt=""><span>No database: demo patients are synthetic or public TREC cases</span></div>
      </div>
      <div class="gcard limits a rise" style="--d:1.5s"><h3>Honest limits</h3><ul><li>Demo patients are synthetic or public benchmark cases</li><li>No efficacy or diagnostic claims</li><li>Public endpoint: no contractual EU region today</li><li>About 1 in 4 benchmark verdicts is still wrong: the nurse always checks</li></ul></div>
    </div>
    <div class="src">As implemented in the MatchLab code: the scrubber runs on patient text before every model call; there is no database. Benchmark error rate from /eval.</div>
  </section>

  <!-- 11 ROADMAP -->
  <section class="slide" data-light="center" data-label="Roadmap"
    data-n="4:45-4:50 · Roadmap. 'Today every verdict comes from open Nemotron, unmodified. Next: a patient-facing trial finder - patients upload their letter, see matching trials in plain language, and bring them to their doctor.' (No diagnosis function: say so if asked.) 'We fine-tuned on Token Factory: an 8B specialist scored .674 versus .635 untuned, not yet significant, at about 1/7 of the cost per check. Next: reasoning-distilled data. Then a pilot on a dedicated EU endpoint and on-prem.' Never claim a fine-tuned model runs in the product: it is not used in the live verdict (production advisory specialists are Nemotron 3.5 Lightning stand-ins; 'Specialists advise, Nemotron decides'). Selected on the 2021 held-out set, not on test; .674 CI .618-.731, +.039 vs untuned, p = .16 (not significant); the .729 demo configuration is significantly better than the specialist. Never say 'better' for the specialist.">
    <div class="kicker a" style="--d:0s">Roadmap</div>
    <div class="kline c" style="top:160px"><span class="kin" data-k data-start=".15">From open models to <em>your own model.</em></span></div>
    <div class="road">
      <svg class="wire" viewBox="0 0 1680 40" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M0 20 H1680"/></svg>
      <div class="rnode gcard a pop now" style="--d:1.0s"><small>Today</small><b>Live on open Nemotron</b><span>Super VL reads and orchestrates, Super judges; no Nemotron training</span></div>
      <div class="rnode gcard a pop" style="--d:1.2s"><small>Next</small><b>Patient-facing trial finder</b><span>patients upload their letter, see matching trials in plain language and bring them to their doctor. No diagnosis.</span></div>
      <div class="rnode gcard a pop" style="--d:1.4s"><small>Specialist</small><b>Fine-tuned 8B specialist: .674 vs .635 untuned</b><span>on Token Factory, not yet significant, at ~1/7 of the cost per check. Next: reasoning-distilled data</span></div>
      <div class="rnode gcard a pop" style="--d:1.6s"><small>Pilot</small><b>EU dedicated endpoint</b><span>2-3 trial sites</span></div>
      <div class="rnode gcard a pop" style="--d:1.75s"><small>Scale</small><b>On-prem</b><span>open weights inside the hospital</span></div>
    </div>
    <div class="src">Nemotron runs unmodified today. Specialist: Qwen3-8B, LoRA fine-tuned on Token Factory with TREC 2021 pairs, selected on 2021 held-out data; macro-F1 .674 (95% CI .618-.731) on the 300 TREC CT 2022 test pairs vs .635 untuned (+.039, p = .16, not significant), about 1/7 of Nemotron Super's cost per check. Not used in the live verdict. All runs on /eval.</div>
  </section>

  <!-- 12 CLOSE -->
  <section class="slide" data-light="lockup" data-label="MatchLab"
    data-n="4:50-5:00 · Close. 'MatchLab: the right trial for the right patient, on open models. On par with Claude Opus 5.5 at 1/30 of the cost, on open weights. We are looking for our first pilot trial sites. Try it at matchlab-app.pages.dev.'">
    <div class="wwash"></div>
    <div class="motif m12 a" style="--d:1.6s" aria-hidden="true"><span class="orb og"><i></i></span><span class="orb ob o1"><i></i></span><span class="orb ob o2"><i></i></span><span class="orb ob o3"><i></i></span><span class="orb ob o4"><i></i></span><span class="orb ob o5"><i></i></span></div>
    <div class="lockup">
      <div class="mark a pop" style="--d:1.0s"><svg viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="2.6"><circle cx="13.5" cy="17" r="7"/><circle cx="20.5" cy="17" r="7" opacity=".55"/></svg></div>
      <div class="word a" style="--d:1.15s">Match<span>Lab</span></div>
    </div>
    <div class="kline c" style="top:640px"><span class="kin small" data-k data-start="1.5">The right trial for the right patient, on <em>open models.</em></span></div>
    <div class="cta a pop" style="--d:2.6s"><i class="live"></i>matchlab-app.pages.dev</div>
    <div class="ask a" style="--d:2.8s">Looking for our first 2-3 pilot trial sites</div>
    <div class="qr qclose a pop" style="--d:2.2s"><img src="${A.qr_agent_svg}" alt="QR code: matchlab-app.pages.dev/agent"><span>Try it yourself</span><small>matchlab-app.pages.dev/agent</small><a class="gh" href="https://github.com/MatchLab-Hack/matchlab" target="_blank" rel="noopener"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>View on GitHub</a></div>
    <div class="powered a" style="--d:3.0s">Powered by NVIDIA Nemotron on Nebius Token Factory · Batu, Youssef, Ansor Juraev · Accel AI Innovate Berlin</div>
  </section>

  <svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <defs>
      <linearGradient id="gMark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2320"/><stop offset="1" stop-color="#1a1614"/></linearGradient>
    </defs>
  </svg>

  <div id="bar"><i></i></div>
  <div id="hud"></div>
</div>`;
