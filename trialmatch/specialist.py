"""Client for the trained TrialMatch specialist (LoRA of Qwen3-Nemotron-32B-RLBFF) behind an OpenAI-compatible endpoint.

One call per (patient, trial). The prompt is exactly the training prompt (core.STUDENT_SYSTEM + core.user_message),
the answer is the compact JSON {"relevant", "criteria", "label"}. The result is what MatchLab's specialist slot needs:
a verdict and a confidence, plus the label distribution and P(relevant) read from token logprobs.

Confidence:
  - logprobs with top_logprobs: softmax over the three label values at the label token(s) -> P(emitted label)
  - logprobs without alternatives: exp(sum of logprobs of the emitted label's tokens)
  - no logprobs: 1.0 for a readable label, 0.0 for unreadable output (verdict "unknown", escalate to Super VL)

Config (env): SPECIALIST_BASE_URL (".../v1"), SPECIALIST_MODEL, SPECIALIST_API_KEY (optional),
SPECIALIST_TIMEOUT_S (90), SPECIALIST_MAX_TOKENS (2048), SPECIALIST_THINKING (off|on|default, default off),
SPECIALIST_ESCALATE_BELOW (0.6).

Smoke test against a live endpoint (calls the endpoint, nothing else):
  python -m trialmatch.specialist --n 12
"""
from __future__ import annotations

import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Callable

from trialmatch.core import LABELS, STUDENT_SYSTEM, parse_output, user_message, validate

UNKNOWN = "unknown"


# ---------------------------------------------------------------- config
@dataclass
class SpecialistConfig:
    base_url: str
    model: str
    api_key: str = ""
    timeout_s: float = 90.0
    max_tokens: int = 2048
    thinking: str = "off"
    top_logprobs: int = 5
    escalate_below: float = 0.6
    extra_body: dict = field(default_factory=dict)

    @classmethod
    def from_env(cls, env=os.environ) -> "SpecialistConfig":
        url = env.get("SPECIALIST_BASE_URL", "").strip().rstrip("/")
        model = env.get("SPECIALIST_MODEL", "").strip()
        if not url or not model:
            raise SystemExit("set SPECIALIST_BASE_URL (OpenAI-compatible, ending in /v1) and SPECIALIST_MODEL")
        return cls(
            base_url=url if url.endswith("/v1") else url + "/v1", model=model,
            api_key=env.get("SPECIALIST_API_KEY", "").strip(),
            timeout_s=float(env.get("SPECIALIST_TIMEOUT_S") or 90),
            max_tokens=int(env.get("SPECIALIST_MAX_TOKENS") or 2048),
            thinking=(env.get("SPECIALIST_THINKING") or "off").strip(),
            escalate_below=float(env.get("SPECIALIST_ESCALATE_BELOW") or 0.6),
            extra_body=json.loads(env.get("SPECIALIST_EXTRA_BODY") or "{}"),
        )


def messages(note: str, trial: dict) -> list[dict]:
    """The training prompt, byte for byte."""
    return [{"role": "system", "content": STUDENT_SYSTEM}, {"role": "user", "content": user_message(note, trial)}]


def request_body(note: str, trial: dict, cfg: SpecialistConfig, logprobs: bool = True) -> dict:
    body = {"model": cfg.model, "messages": messages(note, trial), "temperature": 0, "max_tokens": cfg.max_tokens}
    if logprobs:
        body.update(logprobs=True, top_logprobs=cfg.top_logprobs)
    if cfg.thinking in ("on", "off"):  # same switch as scripts/run_model.py; SFT targets carry no reasoning
        on = cfg.thinking == "on"
        body["chat_template_kwargs"] = {"thinking": on, "enable_thinking": on}
    body.update(cfg.extra_body)
    return body


# ---------------------------------------------------------------- transport
Transport = Callable[[str, dict, dict, float], dict]


class EndpointError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(f"specialist endpoint HTTP {status}: {message[:160]}")
        self.status = status


def http_transport(url: str, headers: dict, body: dict, timeout_s: float) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise EndpointError(e.code, e.read().decode(errors="replace")) from None


def complete(note: str, trial: dict, cfg: SpecialistConfig, transport: Transport = http_transport) -> dict:
    """POST /chat/completions; retried once without logprobs if the endpoint rejects them (HTTP 400)."""
    headers = {"content-type": "application/json"}
    if cfg.api_key:
        headers["authorization"] = f"Bearer {cfg.api_key}"
    url = f"{cfg.base_url}/chat/completions"
    try:
        return transport(url, headers, request_body(note, trial, cfg), cfg.timeout_s)
    except EndpointError as e:
        if e.status != 400:
            raise
        return transport(url, headers, request_body(note, trial, cfg, logprobs=False), cfg.timeout_s)


# ---------------------------------------------------------------- logprobs -> confidence
def _token_spans(content: list[dict]) -> tuple[str, list[tuple[int, int]]]:
    text, spans, pos = [], [], 0
    for t in content:
        s = t.get("token") or ""
        spans.append((pos, pos + len(s)))
        text.append(s)
        pos += len(s)
    return "".join(text), spans


def _value_dist(content: list[dict], spans, joined: str, start: int, emitted: str, candidates) -> tuple[float, dict | None] | None:
    """P(emitted value) and the distribution over candidate values at the value's first token(s).

    `start` is the char offset of the value in the joined token text. Alternatives come from top_logprobs; a token
    shared by several candidates (e.g. "e" for eligible/excluded) is resolved with the next token's alternatives."""
    end = start + len(emitted)
    idx = [i for i, (a, b) in enumerate(spans) if a < end and b > start]
    if not idx:
        return None
    p_emitted = math.exp(sum(float(content[i].get("logprob", 0.0)) for i in idx))

    def dist(k: int, so_far: str) -> dict | None:
        i = idx[k]
        tok = content[i]
        alts = list(tok.get("top_logprobs") or [])
        if not alts:
            return None
        if not any(a.get("token") == tok.get("token") for a in alts):
            alts.append({"token": tok.get("token"), "logprob": tok.get("logprob", 0.0)})
        lead = joined[spans[i][0]:start] if k == 0 else ""  # e.g. the '"' or ':"' merged into the value's first token
        mass = dict.fromkeys(candidates, 0.0)
        for a in alts:
            s = a.get("token") or ""
            if not s.startswith(lead) or len(s) == len(lead):
                continue
            val = so_far + s[len(lead):]
            cons = [c for c in candidates if c.startswith(val) or val.startswith(c)]
            if not cons:
                continue
            p = math.exp(float(a.get("logprob", -1e9)))
            if len(cons) > 1 and a.get("token") == tok.get("token") and k + 1 < len(idx):
                sub = dist(k + 1, val)
                if sub:
                    for c, q in sub.items():
                        mass[c] += p * q
                    continue
            for c in cons:
                mass[c] += p / len(cons)
        total = sum(mass.values())
        return {c: m / total for c, m in mass.items()} if total > 0 else None

    return p_emitted, dist(0, "")


_LABEL_KEY = re.compile(r'"label"\s*:\s*"')
_REL_KEY = re.compile(r'"relevant"\s*:\s*')


def logprob_confidence(choice: dict, label: str, relevant) -> dict:
    """Label distribution, P(emitted label) and P(relevant=true) from a chat choice's logprobs ({} if absent)."""
    content = ((choice.get("logprobs") or {}).get("content")) or []
    if not content:
        return {}
    joined, spans = _token_spans(content)
    tail = joined.rfind("</think>")
    out: dict = {}
    m = list(_LABEL_KEY.finditer(joined))
    if m and joined.startswith(label, m[-1].end()):
        r = _value_dist(content, spans, joined, m[-1].end(), label, LABELS)
        if r:
            out["p_label_tokens"] = r[0]
            if r[1]:
                out["probs"] = r[1]
    if isinstance(relevant, bool):
        mr = _REL_KEY.search(joined, max(tail, 0))
        emitted = "true" if relevant else "false"
        if mr and joined.startswith(emitted, mr.end()):
            r = _value_dist(content, spans, joined, mr.end(), emitted, ("true", "false"))
            if r:
                out["p_relevant"] = r[1]["true"] if r[1] else (r[0] if relevant else 1 - r[0])
    return out


# ---------------------------------------------------------------- the slot
def interpret(response: dict, trial: dict, escalate_below: float = 0.6) -> dict:
    """Turn one chat-completions response into the specialist slot's answer."""
    choice = (response.get("choices") or [{}])[0]
    text = (choice.get("message") or {}).get("content") or ""
    obj = parse_output(text)
    label = obj.get("label") if obj else None
    usage = response.get("usage") or {}
    base = {"usage": {"input_tokens": usage.get("prompt_tokens", 0), "output_tokens": usage.get("completion_tokens", 0)},
            "raw": text}
    if label not in LABELS:
        why = "truncated" if choice.get("finish_reason") == "length" else ("bad_label" if obj else "unparseable")
        return {**base, "verdict": UNKNOWN, "confidence": 0.0, "probs": None, "p_relevant": None, "escalate": True,
                "valid": False, "check": why, "relevant": None, "criteria": []}
    ok, check = validate(obj, trial)
    lp = logprob_confidence(choice, label, obj.get("relevant"))
    probs = lp.get("probs")
    if probs:
        confidence, source = probs[label], "top_logprobs"
    elif "p_label_tokens" in lp:
        confidence, source = lp["p_label_tokens"], "logprobs"
    else:
        confidence, source = 1.0, "no_logprobs"
    return {**base, "verdict": label, "confidence": round(confidence, 6), "confidence_source": source,
            "probs": probs, "p_relevant": lp.get("p_relevant"), "escalate": confidence < escalate_below,
            "valid": ok, "check": check, "relevant": obj.get("relevant"),
            "criteria": obj.get("criteria") if isinstance(obj.get("criteria"), list) else []}


def screen(note: str, trial: dict, cfg: SpecialistConfig | None = None, transport: Transport = http_transport) -> dict:
    """Screen one (patient, trial) pair. `trial` is this repo's trial dict (see from_app_trial for app rows).

    Returns {"verdict": eligible|excluded|not_relevant|unknown, "confidence": 0..1, "escalate": bool, "probs",
    "p_relevant", "valid", "check", "criteria", "latency_ms", "usage", "raw"}. Endpoint errors raise; unreadable
    output never raises (verdict "unknown", confidence 0, escalate True -> Super VL decides)."""
    cfg = cfg or SpecialistConfig.from_env()
    t0 = time.perf_counter()
    response = complete(note, trial, cfg, transport)
    out = interpret(response, trial, cfg.escalate_below)
    out["latency_ms"] = round((time.perf_counter() - t0) * 1000)
    return out


def from_app_trial(t: dict) -> dict:
    """MatchLab trial (camelCase Trial or a snake_case ClinicalTrials.gov row) -> this repo's trial dict."""
    from trialmatch.testsets import to_trial
    if "nct_id" in t:
        return to_trial(t)
    return to_trial({
        "nct_id": t["nctId"], "title": t.get("title"), "brief_summary": t.get("summary"),
        "conditions": t.get("conditions"), "sex": t.get("sex"), "min_age": t.get("minAge"),
        "max_age": t.get("maxAge"), "healthy_volunteers": t.get("healthyVolunteers"),
        "eligibility_criteria": t.get("eligibilityCriteria"),
    })


# ---------------------------------------------------------------- smoke test against a live endpoint
def _main(argv=None) -> None:
    import argparse
    import statistics
    from trialmatch import testsets

    ap = argparse.ArgumentParser(description="Smoke-test the live specialist endpoint on the matchlab300 set")
    ap.add_argument("--n", type=int, default=12, help="pairs to send (spread over the three labels)")
    a = ap.parse_args(argv)
    cfg = SpecialistConfig.from_env()
    rows = testsets.read_rows()
    by = {lab: [r for r in rows if r["label_name"] == lab] for lab in LABELS}
    picked = [by[LABELS[i % 3]][i // 3] for i in range(a.n)]
    hits, lat, valid, rows_out = 0, [], 0, []
    for r in picked:
        out = screen(r["patient_text"], testsets.to_trial(r), cfg)
        hits += out["verdict"] == r["label_name"]
        valid += out["valid"]
        lat.append(out["latency_ms"])
        rows_out.append(out)
        print(f'{r["pair_id"]:<22} gold={r["label_name"]:<12} got={out["verdict"]:<12} conf={out["confidence"]:.3f} '
              f'p_rel={out["p_relevant"] if out["p_relevant"] is None else round(out["p_relevant"], 3)} '
              f'{out["check"]:<20} {out["latency_ms"]} ms')
    n = len(picked)
    print(f"\naccuracy {hits}/{n}  strict-valid {valid}/{n}  latency p50 {statistics.median(lat):.0f} ms  max {max(lat)} ms  "
          f"out tokens mean {statistics.mean(o['usage']['output_tokens'] for o in rows_out):.0f}")


if __name__ == "__main__":
    _main()
