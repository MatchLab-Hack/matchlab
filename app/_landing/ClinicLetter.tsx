/**
 * A completely fictional clinic letter for TREC CT 2022 patient 12 (synthetic topic, no real patient).
 * One source for two uses: the landing's "01 Intake" visual (tilted, personal data blacked out by animation)
 * and the PNG that Nemotron 3.5 Super VL reads live (public/demo-docs/clinic-letter-patient12.png, rendered by
 * scripts/render-clinic-letter.tsx). Every name, place, date and number here is invented.
 * Sizes are in em: the container's font-size scales the whole page (width 60em).
 */

export const LETTER_CSS = `
.cl { box-sizing: border-box; width: 60em; padding: 3.4em 3.8em 2.6em; position: relative; color: #23201d;
  font-family: var(--ml-font-sans, "Helvetica Neue", Helvetica, Arial, sans-serif); font-size: inherit; line-height: 1.45;
  background-color: #fbfaf6;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.05'/%3E%3C/svg%3E"),
    linear-gradient(180deg, #fdfcf9, #f6f3ec); }
.cl * { box-sizing: border-box; }
.cl-head { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 1.1em; border-bottom: 0.12em solid #2f4b5c; }
.cl-brand { display: flex; gap: 0.8em; align-items: center; }
.cl-brand b { display: block; font-family: var(--ml-font-serif, Georgia, "Times New Roman", serif); font-weight: 500; font-size: 1.75em; letter-spacing: -0.01em; color: #2f4b5c; line-height: 1.1; }
.cl-brand span { font-size: 0.85em; color: #5d6b73; letter-spacing: 0.04em; text-transform: uppercase; }
.cl-addr { text-align: right; font-size: 0.82em; color: #5d5852; line-height: 1.5; }
.cl-meta { display: flex; justify-content: space-between; margin-top: 1.5em; font-size: 0.92em; }
.cl-to { line-height: 1.5; }
.cl-re { margin-top: 1.3em; padding: 0.6em 0.8em; background: rgb(47 75 92 / 0.06); border-left: 0.2em solid #2f4b5c; font-size: 0.95em; }
.cl-re b { font-weight: 600; }
.cl-pii { position: relative; white-space: nowrap; }
.cl h4 { margin: 1.25em 0 0.35em; font-size: 0.78em; letter-spacing: 0.1em; text-transform: uppercase; color: #2f4b5c; font-weight: 700; }
.cl p { margin: 0 0 0.45em; }
.cl ol { margin: 0; padding-left: 1.3em; list-style: decimal; }
.cl li { margin: 0 0 0.2em; }
.cl table { width: 100%; border-collapse: collapse; font-size: 0.92em; }
.cl th { text-align: left; font-weight: 600; color: #5d5852; border-bottom: 0.08em solid #b9b3a9; padding: 0.25em 0.4em 0.3em 0; }
.cl td { border-bottom: 0.06em solid #ddd7cc; padding: 0.3em 0.4em 0.3em 0; }
.cl-sign { display: flex; align-items: flex-end; justify-content: space-between; margin-top: 1.6em; }
.cl-sig { font-family: var(--ml-font-serif, Georgia, serif); font-style: italic; font-size: 1.7em; color: #213a6b; line-height: 1; }
.cl-stamp { width: 7.2em; height: 7.2em; transform: rotate(-12deg); opacity: 0.55; color: #2a4f8f; }
.cl-foot { display: flex; justify-content: space-between; margin-top: 1.6em; padding-top: 0.7em; border-top: 0.06em solid #cfc8bc; font-size: 0.75em; color: #7a746b; }
.cl-synth { font-weight: 600; color: #8a5a2b; }
`;

/** Neutral fantasy mark: two leaves in a ring. Not any real clinic's logo. */
function Logo() {
  return (
    <svg width="3.2em" height="3.2em" viewBox="0 0 48 48" fill="none" aria-hidden>
      <circle cx="24" cy="24" r="22" stroke="#2f4b5c" strokeWidth="2.2" />
      <path d="M23 11c-7 3-10 10-9 21 5-1 9-5 9-12z" fill="#2f4b5c" opacity=".85" />
      <path d="M25 11c7 3 10 10 9 21-5-1-9-5-9-12z" fill="#7a9a6a" opacity=".9" />
      <path d="M24 12v24" stroke="#fbfaf6" strokeWidth="1.4" />
    </svg>
  );
}

function Stamp() {
  return (
    <svg className="cl-stamp" viewBox="0 0 100 100" aria-hidden>
      <defs><path id="cl-ring" d="M50 50 m-38 0 a38 38 0 1 1 76 0 a38 38 0 1 1 -76 0" /></defs>
      <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="50" cy="50" r="30" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <text fontSize="8.6" fontFamily="Helvetica, Arial, sans-serif" fontWeight="700" letterSpacing="1.4" fill="currentColor"><textPath href="#cl-ring">LARKHAVEN CHEST CLINIC · RESPIRATORY ·</textPath></text>
      <text x="50" y="54" textAnchor="middle" fontSize="10" fontFamily="Georgia, serif" fill="currentColor">14.11.26</text>
    </svg>
  );
}

/** Personal data: plain in the PNG (the model reads it, the scrubber removes it); blacked out by animation on the landing. */
function Pii({ children }: { children: string }) {
  return <span className="cl-pii" data-pii>{children}</span>;
}

export function ClinicLetter() {
  return (
    <article className="cl" aria-label="Synthetic demo clinic letter">
      <header className="cl-head">
        <div className="cl-brand"><Logo /><div><b>Larkhaven Chest Clinic</b><span>Department of Respiratory Medicine</span></div></div>
        <div className="cl-addr">14 Thistlewood Row<br />Larkhaven LV2 9QX<br />Tel 0100 555 0142</div>
      </header>

      <div className="cl-meta">
        <div className="cl-to">Dr. Hal Ostrander<br />Corriway Family Practice<br />3 Quillmere Lane, Larkhaven</div>
        <div>14 November 2026</div>
      </div>

      <div className="cl-re">
        <b>Re:</b> Mr. <Pii>Tobias Wrenfield</Pii> · DOB <Pii>03 July 1979</Pii> (47 years) · MRN <Pii>LH-0412-7781</Pii>
      </div>

      <p style={{ marginTop: "1.2em" }}>Dear Dr. Ostrander,</p>
      <p>I reviewed this 47-year-old man in the respiratory clinic today. He attended for a routine check-up and reports a chronic cough and occasional but progressive dyspnoea.</p>

      <h4>Diagnoses</h4>
      <ol>
        <li>Pulmonary fibrosis, lower-lobe predominant, with asbestos bodies on lung histology (asbestosis)</li>
        <li>Mild bilateral pleural effusion with diffuse pleural thickening</li>
        <li>Hypertension</li>
        <li>Osteoarthritis</li>
      </ol>

      <h4>History</h4>
      <p>Former construction worker with chronic occupational asbestos exposure. Current smoker, one pack of cigarettes per day. No alcohol or illicit drug use. On examination: decreased breath sounds and dullness to percussion at the base of both lungs.</p>

      <h4>Medications</h4>
      <table>
        <thead><tr><th>Drug</th><th>Dose</th><th>Frequency</th><th>Indication</th></tr></thead>
        <tbody>
          <tr><td>Amlodipine</td><td>5 mg</td><td>Once daily</td><td>Hypertension</td></tr>
          <tr><td>Paracetamol</td><td>1 g</td><td>Up to four times daily, as needed</td><td>Osteoarthritis</td></tr>
        </tbody>
      </table>

      <h4>Investigations</h4>
      <p><b>Chest CT (02 Nov 2026):</b> mild bilateral pleural effusion and diffuse thickening of the pleura.</p>
      <p><b>Lung biopsy:</b> pulmonary fibrosis, most predominant in the lower lobes, with asbestos bodies (golden-brown beaded rods with translucent centres).</p>
      <p><b>Spirometry and gas transfer (DLCO):</b> requested, results pending.</p>

      <h4>Plan</h4>
      <ol>
        <li>Referral to the interstitial lung disease clinic.</li>
        <li>Full pulmonary function tests including DLCO.</li>
        <li>Smoking cessation support offered and accepted.</li>
        <li>Screen for suitable clinical trials in pulmonary fibrosis.</li>
        <li>Review in six weeks.</li>
      </ol>

      <div className="cl-sign">
        <div>
          <p style={{ marginBottom: "0.6em" }}>Kind regards,</p>
          <div className="cl-sig">Imogen Vale</div>
          <p style={{ marginTop: "0.4em", fontSize: "0.9em", color: "#5d5852" }}>Dr. Imogen Vale, Consultant Respiratory Physician</p>
        </div>
        <Stamp />
      </div>

      <footer className="cl-foot">
        <span className="cl-synth">Synthetic demo document. All names, places, dates and numbers are fictional.</span>
        <span>Page 1 of 1</span>
      </footer>
    </article>
  );
}
