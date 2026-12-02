#!/bin/sh
# Score two adapters side by side on ONE warm server (one cold start), with label-token logprobs (confidence).
#   scripts/score_ab.sh /adapters/modal-wave2 qwen32_w2_lp /adapters/modal-wave1 qwen32_w1_lp
# A is served as "trialmatch", B as "trialmatch_b". Both run matchlab300 + dev with the exact student prompt and
# --logprobs, so every row carries probs/confidence for the safety-threshold analysis (scripts/safety_threshold.py).
set -u
A="$1"; TA="$2"; B="$3"; TB="$4"
cd "$(dirname "$0")/.." || exit 1
M=.venv/bin/modal; PY=.venv/bin/python
URL=https://thewingthewong--trialmatch-specialist-specialist.us-east.modal.direct
LOG=data/logs/score_ab_${TA}_${TB}.log
stop() { $M app stop trialmatch-specialist -y >> "$LOG" 2>&1; echo "$(date +%T) app stopped" | tee -a "$LOG"; }
echo "$(date +%T) A/B scoring $A ($TA) and $B ($TB)" | tee "$LOG"
$M app stop trialmatch-specialist -y >> "$LOG" 2>&1
$M run serve/modal_app.py::use_adapter --path "$A" --base qwen --tag "$TA" --extra "trialmatch_b=$B" >> "$LOG" 2>&1 || { echo "use_adapter failed"; tail -5 "$LOG"; exit 2; }
$M deploy serve/modal_app.py >> "$LOG" 2>&1 || { echo "deploy failed"; tail -5 "$LOG"; exit 2; }
set -a; . data/serve_secrets.env; set +a
end=$(( $(date +%s) + 900 ))
until [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $VLLM_API_KEY" "$URL/v1/models")" = "200" ]; do
  [ "$(date +%s)" -ge "$end" ] && { echo "server not ready after 15 min" | tee -a "$LOG"; stop; exit 3; }
  sleep 30
done
echo "$(date +%T) server ready" | tee -a "$LOG"
curl -s -H "Authorization: Bearer $VLLM_API_KEY" "$URL/v1/models" | $PY -c "import sys,json; print('served models:', [m['id'] for m in json.load(sys.stdin)['data']])" | tee -a "$LOG"
C="--system student --thinking off --base-url $URL/v1 --api-key-env VLLM_API_KEY --budget 5 --concurrency 10 --logprobs"
$PY scripts/run_model.py --testset matchlab300 $C --model trialmatch   --cache-salt "$A" --tag "$TA" >> "$LOG" 2>&1 &
$PY scripts/run_model.py --split dev           $C --model trialmatch   --cache-salt "$A" --tag "$TA" >> "$LOG" 2>&1 &
$PY scripts/run_model.py --testset matchlab300 $C --model trialmatch_b --cache-salt "$B" --tag "$TB" >> "$LOG" 2>&1 &
$PY scripts/run_model.py --split dev           $C --model trialmatch_b --cache-salt "$B" --tag "$TB" >> "$LOG" 2>&1 &
wait
grep -E "^DONE|agreement by gold" "$LOG"
stop
