"""List a finished Token Factory fine-tuning job's checkpoints and download the final LoRA adapter.

  python scripts/download_checkpoint.py                    # list only (default): job from data/runs/train_job.json
  python scripts/download_checkpoint.py ftjob-... --list   # same, explicit job id
  python scripts/download_checkpoint.py --download         # download the final checkpoint to data/checkpoints/<job_id>/

How Token Factory exposes checkpoints (docs, read 2026-12-02):
  https://docs.tokenfactory.nebius.com/post-training/how-to-fine-tune  ("7. Download checkpoints and model files")
  - GET /v1/fine_tuning/jobs/{job_id}/checkpoints -> data[]: id, step_number, metrics, fine_tuned_model_checkpoint,
    result_files (ids of every file that belongs to the checkpoint)        [python: fine_tuning.jobs.checkpoints.list]
  - GET /v1/files/{file_id}          -> filename like "<checkpoint_id>/adapter_config.json"  [files.retrieve]
  - GET /v1/files/{file_id}/content  -> the bytes                                         [files.content]
  - "Use the latest checkpoint for deployment"; with lora=true only adapter weights are trained (PEFT layout:
    adapter_config.json + adapter_model.safetensors).
  Also in the OpenAPI spec (https://api.tokenfactory.nebius.com/openapi.json): GET /v1/files/{file_id}/link returns a
  download URL; not needed here.
What is verified: the endpoints and field names above (docs + OpenAPI). Not yet verified: the exact file set of a
real LoRA checkpoint (the docs only name adapter_config.json), so archives (.tar/.tar.gz/.zip) are unpacked and the
adapter is looked for anywhere under the folder.

Read-only: only GET calls. Writes data/checkpoints/<job_id>/ (adapter files + manifest.json) and a
data/checkpoints/.gitignore so the weights never get committed.
Exit codes: 0 ok, 2 no job / job not found, 3 job not succeeded (download refused), 4 download is not a valid adapter.
"""
import argparse
import json
import os
import shutil
import struct
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = "https://api.tokenfactory.nebius.com/v1/"
EXPECTED_RANK = 16
ADAPTER_WEIGHTS = ("adapter_model.safetensors", "adapter_model.bin")


def load_env(root=ROOT):
    env = Path(root) / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def job_record(root=ROOT):
    """The record train_nemotron.py writes, or None if no job was launched yet."""
    p = Path(root) / "data/runs/train_job.json"
    return json.loads(p.read_text()) if p.exists() else None


def resolve_job_id(arg, root=ROOT):
    if arg:
        return arg
    rec = job_record(root)
    return rec.get("job_id") if rec else None


def checkpoint_dir(root, job_id):
    """Where the final adapter of job_id lives: data/checkpoints/<job_id>/ (job ids are checked, no path tricks)."""
    if not job_id or "/" in job_id or "\\" in job_id or job_id in (".", ".."):
        raise ValueError(f"bad job id: {job_id!r}")
    return Path(root) / "data/checkpoints" / job_id


def pick_final(checkpoints):
    """The checkpoint to serve: highest step_number, ties broken by created_at (docs: use the latest)."""
    if not checkpoints:
        return None
    return max(checkpoints, key=lambda c: (c.get("step_number") or 0, c.get("created_at") or 0))


def local_name(filename, checkpoint_id):
    """Turn the API filename ('<checkpoint_id>/sub/x.json') into a safe relative path inside the adapter folder."""
    parts = [p for p in filename.replace("\\", "/").split("/") if p not in ("", ".", "..")]
    if parts and parts[0] == checkpoint_id:
        parts = parts[1:]
    if not parts:
        raise ValueError(f"empty filename from API: {filename!r}")
    return Path(*parts)


def unpack_archives(folder):
    """Extract any .tar/.tar.gz/.tgz/.zip in folder (path-traversal safe). Returns the archives it unpacked."""
    done = []
    for p in sorted(Path(folder).rglob("*")):
        name = p.name.lower()
        if not p.is_file():
            continue
        if name.endswith((".tar", ".tar.gz", ".tgz")):
            with tarfile.open(p) as t:
                t.extractall(p.parent, filter="data")
        elif name.endswith(".zip"):
            with zipfile.ZipFile(p) as z:
                for m in z.namelist():
                    target = (p.parent / m).resolve()
                    if not str(target).startswith(str(p.parent.resolve())):
                        raise ValueError(f"unsafe path in {p.name}: {m}")
                z.extractall(p.parent)
        else:
            continue
        done.append(p.name)
    return done


def safetensors_tensors(path):
    """Number of tensors in a .safetensors file, read from its header only (no torch/safetensors needed)."""
    with open(path, "rb") as f:
        (n,) = struct.unpack("<Q", f.read(8))
        if n <= 0 or n > 100_000_000:
            raise ValueError("implausible header size")
        header = json.loads(f.read(n))
    return len([k for k in header if k != "__metadata__"])


def find_adapter(folder):
    """The directory that holds adapter_config.json (folder itself or a subfolder from an archive), else None."""
    hits = sorted(Path(folder).rglob("adapter_config.json"), key=lambda p: len(p.parts))
    return hits[0].parent if hits else None


def verify_adapter(folder):
    """Check a PEFT LoRA adapter folder. Returns (ok, info dict, list of problems; warnings start with 'warn:')."""
    problems, info = [], {}
    adir = find_adapter(folder)
    if adir is None:
        return False, info, ["no adapter_config.json"]
    info["adapter_dir"] = str(adir)
    try:
        cfg = json.loads((adir / "adapter_config.json").read_text())
    except ValueError as ex:
        return False, info, [f"adapter_config.json is not JSON: {ex}"]
    for k in ("peft_type", "r", "lora_alpha", "target_modules", "base_model_name_or_path"):
        info[k] = cfg.get(k)
    if cfg.get("peft_type", "LORA") != "LORA":
        problems.append(f"peft_type is {cfg.get('peft_type')}, not LORA")
    if cfg.get("r") != EXPECTED_RANK:
        problems.append(f"warn: rank r={cfg.get('r')} (expected {EXPECTED_RANK}; serve/modal_app.py max_lora_rank must be >= r)")
    weights = [adir / w for w in ADAPTER_WEIGHTS if (adir / w).exists()]
    if not weights:
        problems.append("no adapter_model.safetensors (or .bin)")
    else:
        info["weights"] = weights[0].name
        info["weights_mb"] = round(weights[0].stat().st_size / 1e6, 1)
        if weights[0].suffix == ".safetensors":
            try:
                info["n_tensors"] = safetensors_tensors(weights[0])
                if info["n_tensors"] == 0:
                    problems.append("adapter_model.safetensors has no tensors")
            except (ValueError, struct.error) as ex:
                problems.append(f"adapter_model.safetensors unreadable: {ex}")
    ok = not [p for p in problems if not p.startswith("warn:")]
    return ok, info, problems


def ignore_weights(root):
    """data/checkpoints/ is not in the repo .gitignore; keep multi-hundred-MB weights out of git."""
    d = Path(root) / "data/checkpoints"
    d.mkdir(parents=True, exist_ok=True)
    gi = d / ".gitignore"
    if not gi.exists():
        gi.write_text("# downloaded LoRA weights: never commit\n*\n")


def dump(obj):
    return obj.model_dump() if hasattr(obj, "model_dump") else dict(obj)


def download_file(client, file_id, dest):
    """Stream one file to disk (falls back to the buffered call on SDKs without streaming responses)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    try:
        with client.with_streaming_response.files.content(file_id) as r:
            r.stream_to_file(tmp)
    except AttributeError:
        client.files.content(file_id).write_to_file(tmp)
    tmp.replace(dest)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("job_id", nargs="?", help="default: data/runs/train_job.json")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--list", action="store_true", help="list checkpoints and files only (default)")
    mode.add_argument("--download", action="store_true", help="download the final checkpoint's files")
    ap.add_argument("--checkpoint", help="checkpoint id to download instead of the final one")
    ap.add_argument("--root", default=str(ROOT), help="repo root holding data/ and .env (default: this checkout)")
    a = ap.parse_args(argv)
    root = Path(a.root)

    job_id = resolve_job_id(a.job_id, root)
    if not job_id:
        print(f"no job yet: {root / 'data/runs/train_job.json'} does not exist and no job id was given.\n"
              "Launch with scripts/train_nemotron.py --go first, or pass a job id.")
        return 2

    from openai import NotFoundError, OpenAI
    load_env(root)
    if not os.environ.get("NEBIUS_API_KEY"):
        print(f"NEBIUS_API_KEY not set (looked in the environment and {root / '.env'})")
        return 2
    client = OpenAI(base_url=API, api_key=os.environ["NEBIUS_API_KEY"])
    try:
        job = dump(client.fine_tuning.jobs.retrieve(job_id))
    except NotFoundError:
        print(f"job {job_id} not found on this account")
        return 2
    print(f"job {job_id}: {job.get('status')} | model {job.get('model')} | fine_tuned_model {job.get('fine_tuned_model')}")
    if job.get("error"):
        print("  error:", job.get("error"))
    ckpts = [dump(c) for c in client.fine_tuning.jobs.checkpoints.list(job_id).data]
    final = pick_final(ckpts)
    print(f"{len(ckpts)} checkpoint(s); final = {final and final['id']}")
    for c in sorted(ckpts, key=lambda c: c.get("step_number") or 0):
        tag = "  <- final" if c is final else ""
        print(f"  {c['id']} step {c.get('step_number')} metrics {c.get('metrics')} files {len(c.get('result_files') or [])}{tag}")
    print("job result_files:", job.get("result_files") or [])

    chosen = final if not a.checkpoint else next((c for c in ckpts if c["id"] == a.checkpoint), None)
    if a.checkpoint and chosen is None:
        print(f"checkpoint {a.checkpoint} is not in this job")
        return 2
    files = []
    for fid in (chosen or {}).get("result_files") or []:
        meta = dump(client.files.retrieve(fid))
        files.append((fid, meta.get("filename") or fid, meta.get("bytes")))
        print(f"    {fid}  {meta.get('filename')}  {meta.get('bytes')} bytes")

    if not a.download:
        print("list only; add --download to fetch the final checkpoint into", checkpoint_dir(root, job_id))
        return 0
    if job.get("status") != "succeeded":
        print(f"refusing to download: job is {job.get('status')}, not succeeded")
        return 3
    if not files:
        print("final checkpoint has no result_files")
        return 4

    ignore_weights(root)
    out = checkpoint_dir(root, job_id)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for fid, fname, size in files:
        dest = out / local_name(fname, chosen["id"])
        print(f"  downloading {fname} ({size or '?'} bytes) -> {dest.relative_to(root)}", flush=True)
        download_file(client, fid, dest)
    unpacked = unpack_archives(out)
    ok, info, problems = verify_adapter(out)
    rec = job_record(root) or {}
    manifest = {"job_id": job_id, "checkpoint_id": chosen["id"], "step_number": chosen.get("step_number"),
                "metrics": chosen.get("metrics"), "base_model": job.get("model"),
                "from_checkpoint": rec.get("from_checkpoint") if rec.get("job_id") == job_id else None,
                "files": [f[1] for f in files], "unpacked": unpacked, "adapter": info, "problems": problems}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str))
    print("adapter:", json.dumps(info, default=str))
    for p in problems:
        print("  ", p)
    if not ok:
        print("NOT a usable PEFT adapter; see problems above and", out / "manifest.json")
        return 4
    print("OK: PEFT LoRA adapter at", info["adapter_dir"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
