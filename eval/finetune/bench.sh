#!/usr/bin/env bash
# Protocol A of eval/bench for one model on one TREC split -> eval/finetune/results/<out-tag>.json(l). See README.md.
# usage: FT_URL=https://<ws>--matchlab-ft-qwen3-8b-serve.modal.run/v1/ eval/finetune/bench.sh <model-name> <trec2021|trec2022> <out-tag> [--limit N] [--concurrency N]
# FT_URL unset: the default Token Factory base URL with the caller's NEBIUS_API_KEY.
set -euo pipefail
[ $# -ge 3 ] || { echo "usage: bench.sh <model-name> <trec2021|trec2022> <out-tag> [--limit N] [--concurrency N]" >&2; exit 2; }
model=$1 split=$2 tag=$3
shift 3
here="$(cd "$(dirname "$0")" && pwd)"
case "$split" in
  trec2021) ;;
  trec2022) [ -f "$here/FROZEN.json" ] || { echo "refusing trec2022: eval/finetune/FROZEN.json (the frozen config) is missing" >&2; exit 3; } ;;
  *) echo "split must be trec2021 or trec2022" >&2; exit 2 ;;
esac
if [ -n "${FT_URL:-}" ]; then
  base="${FT_URL%/}/"
  case "$base" in */v1/) ;; *) echo "FT_URL must end with /v1/ (got $FT_URL)" >&2; exit 2 ;; esac
  export NEBIUS_BASE_URL="$base"
  export NEBIUS_API_KEY="${FT_API_KEY:-dummy}" # never send the real Token Factory key to Modal
  export MAX_TOKENS="${FT_MAX_TOKENS:-2048}"   # ft-serve/serve.py runs vLLM with --max-model-len 8192: prompt + 16000 would be rejected
else
  unset NEBIUS_BASE_URL
fi
cd "$here/../.."
exec npx tsx eval/finetune/bench.ts "$model" "$split" "$tag" --concurrency 16 "$@"
