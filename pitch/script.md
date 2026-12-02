# MatchLab - 5-minute talk script ()

Format: 5:00 including live demo. Target about 4:40 spoken, 20 s buffer.
Team: three people: Batu, Youssef, Ansor Juraev, each owning one big task (product, proof/eval, engine + pitch) and one training run (T1/T2/T3).
Deck: deck/index.html (12 slides; one per jury criterion: 2 problem, 3 product, 4 demo, 5 tech, 6 advantage, 10 responsible), press N for notes, F for fullscreen.
Spoken text is a draft; [TODO] marks facts to fill in. One speaker, laptop on stage.

## 0:00 - Problem (slides 1-2, about 1:00)

Every day a drug trial runs late costs about half a million dollars in lost sales, and about 80% of trials miss their enrollment target (Tufts CSDD 2024).
This is a trial coordinator at a hospital. Thousands of trials are recruiting, each with pages of free-text eligibility criteria, and her patients' records are messy notes.
She matches by hand. Patients who could join a trial never hear about it, and sponsors cannot fill their trials.
We built MatchLab for her.

## 1:00 - Live demo (slide 3, about 2:30)

Open https://matchlab-app.pages.dev.
1. Paste the prepared synthetic patient summary.
2. Run the match. While it runs, say: "Retrieval ranks the trials, a small Nemotron model prunes them, and Nemotron Super 120B checks every criterion and quotes the evidence."
3. Open the top trial. Show criteria marked met, violated, unclear, each with the quoted evidence. Say: "Unclear is an answer. It becomes a follow-up question for the nurse."
4. Show one exclusion red flag.
5. Close with: "The coordinator decides. MatchLab shows its reasoning."

If the API is slow: switch to the backup recording or the screenshots on slide 3.

## 3:30 - Numbers (slides 4-6, about 1:00)

Nemotron powers the agent, served on Nebius Token Factory: Lightning pre-filters, Super 120B checks criteria. gpt-oss-120b and Claude are only comparisons.
We tested on TREC Clinical Trials 2022, 300 balanced patient-trial pairs, against each Nemotron model alone, gpt-oss-120b, and Claude. TrialGPT is published context only, a different setup.
[TODO: accuracy], [TODO: cost per patient], [TODO: latency]. Only state what the eval table shows. Close with: calibrated on TREC 2021, tested on 2022 in [TODO: N] minutes, no training.
Why open: hospitals cannot send patient data to a closed API. Open weights run on EU infrastructure or on-prem. Today we use public endpoints; production would use a Nebius EU dedicated endpoint with zero data retention.
YC's Winter 2027 requests ask for exactly this: hospitals "can't send it to an AI API", and companies should "run them where they choose".

## 4:30 - Company (slides 7-10, about 0:30)

The hospital uses MatchLab free. Sponsors and CROs pay per qualified referral, [TODO: price].
Deep 6 AI was acquired by Tempus, Triomics raised $15M for on-prem LLMs in the US. We are the European, open-model version.
Next: specialise a small open model, Qwen3-8B, on our own data (tested on 2022), and move to a dedicated EU endpoint. Nemotron stays the agent.
MatchLab. [TODO: ask]. Try it at matchlab-app.pages.dev.

## Q&A prep (short answers)

- Why not just Claude or gpt-oss? [TODO: from eval] plus data control.
- Is it a medical device? It is decision support for coordinators; [TODO: regulatory position].
- Who pays? Sponsors and CROs per qualified referral.
- Did you fine-tune Nemotron? No: it is not in Token Factory's LoRA list. Nemotron powers the agent; training is a Qwen3-8B specialisation experiment [TODO: results or pending].

## Stage checklist

- [ ] Open the deck URL in incognito on the stage computer's browser and click through all slides
- [ ] Open the live app in incognito, run the sample patient once to warm up and confirm the API works
- [ ] Sample synthetic patient summary in clipboard and in a text file
- [ ] Backup screen recording of the full demo on the desktop, plus screenshots on slide 3
- [ ] Deck has no [TODO] left (search the HTML for "TODO")
- [ ] Notifications off, Do Not Disturb on, Wi-Fi checked, hotspot as fallback
- [ ] Vercel deployment protection off for the app and deck
- [ ] Timed run-through at least twice, under 5:00
- [ ] Browser zoom 100%, fullscreen with F
