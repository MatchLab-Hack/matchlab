#!/bin/sh
# Score one finished fine-tuning job end to end on Modal, then stop the GPU.
#   scripts/score_job.sh <job_id> <tag>        e.g. scripts/score_job.sh ftjob-3d18... qwen32_w2
#   scripts/score_job.sh /adapters/modal-wave1 qwen32_w1_modal   (adapter already on the Modal volume)
# Steps: download the final LoRA checkpoint -> upload to the Modal Volume -> (re)deploy -> warm the server
# (bounded: 15 min) -> score matchlab300 and dev in parallel with the exact student prompt -> evaluate -> app stop.
# Never prints secrets: the serving key is loaded from data/serve_secrets.env into the environment only.
set -u
JOB="$1"; TAG="$2"
cd "$(dirname "$0")/.." || exit 1
M=.venv/bin/modal
PY=.venv/bin/python
URL=https://thewingthewong--trialmatch-specialist-specialist.us-east.modal.direct
LOG=data/logs/score_${TAG}.log
mkdir -p data/logs
stop() { $M app stop trialmatch-specialist -y >> "$LOG" 2>&1; echo "$(date +%T) app stopped" | tee -a "$LOG"; }
echo "$(date +%T) scoring $JOB as $TAG" | tee "$LOG"
$M app stop trialmatch-specialist -y >> "$LOG" 2>&1   # server reads serving.json only at container start
case "$JOB" in
  /adapters/*)  # an adapter already on the Modal volume (scripts/modal_train.py output)
    $M run serve/modal_app.py::use_adapter --path "$JOB" --base qwen --tag "$TAG" >> "$LOG" 2>&1 || { echo "use_adapter failed"; tail -5 "$LOG"; exit 2; } ;;
  *)            # a Token Factory job id
    $PY scripts/download_checkpoint.py "$JOB" --download >> "$LOG" 2>&1 || { echo "download failed"; tail -5 "$LOG"; exit 2; }
    $M run serve/modal_app.py::upload --job-id "$JOB" >> "$LOG" 2>&1 || { echo "upload failed"; tail -5 "$LOG"; exit 2; } ;;
esac
$M deploy serve/modal_app.py >> "$LOG" 2>&1 || { echo "deploy failed"; tail -5 "$LOG"; exit 2; }
set -a; . data/serve_secrets.env; set +a
end=$(( $(date +%s) + 900 ))
until [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $VLLM_API_KEY" "$URL/v1/models")" = "200" ]; do
  [ "$(date +%s)" -ge "$end" ] && { echo "server not ready after 15 min" | tee -a "$LOG"; stop; exit 3; }
  sleep 30
done
echo "$(date +%T) server ready" | tee -a "$LOG"
curl -s -H "Authorization: Bearer $VLLM_API_KEY" "$URL/v1/models" | $PY -c "import sys,json; print('served models:', [m['id'] for m in json.load(sys.stdin)['data']])" | tee -a "$LOG"
for S in "--testset matchlab300" "--split dev"; do
  # shellcheck disable=SC2086
  $PY scripts/run_model.py $S --system student --thinking off --base-url "$URL/v1" --api-key-env VLLM_API_KEY \
     --model trialmatch --cache-salt "$JOB" --tag "$TAG" --budget 5 --concurrency 16 >> "$LOG" 2>&1 &
done
wait
grep -E "^DONE|invalid reasons|agreement by gold" "$LOG"
stop
$PY scripts/evaluate.py "data/runs/${TAG}_matchlab300.jsonl" "data/runs/${TAG}_dev.jsonl" 2>&1 | tee -a "$LOG"
