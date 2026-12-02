"""Offline checks for the serving scripts: no network, no Token Factory or Modal calls, no money.

  python -m unittest tests.test_serve -v
"""
import contextlib
import io
import json
import math
import struct
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import download_checkpoint as dl  # noqa: E402
from scripts import endpoint_dryrun as ep  # noqa: E402

try:
    from serve import modal_app  # imports modal; builds objects lazily, no network
except ImportError:  # modal not installed
    modal_app = None


def quiet(fn, *args, **kw):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        out = fn(*args, **kw)
    return out, buf.getvalue()


def write_adapter(folder, r=16, tensors=2):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "adapter_config.json").write_text(json.dumps({
        "peft_type": "LORA", "r": r, "lora_alpha": 2 * r, "target_modules": ["q_proj", "v_proj"],
        "base_model_name_or_path": "Qwen/Qwen3-32B"}))
    header = {f"base_model.model.layers.{i}.lora_A.weight": {"dtype": "BF16", "shape": [r, 8], "data_offsets": [0, 0]}
              for i in range(tensors)}
    header["__metadata__"] = {"format": "pt"}
    h = json.dumps(header).encode()
    (folder / "adapter_model.safetensors").write_bytes(struct.pack("<Q", len(h)) + h)


class DryRunRequest(unittest.TestCase):
    def test_dedicated_shape_matches_schema(self):
        req = ep.build_dedicated("cw-123")
        self.assertEqual((req["method"], req["url"]), ("POST", "https://api.tokenfactory.nebius.com/v0/dedicated_endpoints"))
        body = req["json"]
        for k in ("name", "model_name", "flavor_name", "gpu_type", "region", "gpu_count", "scaling"):  # schema "required"
            self.assertIn(k, body)
        self.assertEqual((body["model_name"], body["flavor_name"], body["gpu_type"], body["gpu_count"], body["region"]),
                         ("Qwen/Qwen3-32B", "base", "gpu-h100-sxm", 1, "eu-north1"))
        self.assertEqual(body["custom_weights_id"], "cw-123")
        self.assertEqual(body["scaling"], {"min_replicas": 1, "max_replicas": 1})
        self.assertEqual(ep.validate_dedicated(body), [])

    def test_missing_weights_and_bad_combos_are_flagged(self):
        self.assertTrue(any("custom_weights_id" in p for p in ep.validate_dedicated(ep.build_dedicated()["json"])))
        self.assertTrue(ep.validate_dedicated(ep.build_dedicated("cw", region="us-central1")["json"]))
        self.assertTrue(ep.validate_dedicated(ep.build_dedicated("cw", gpu_count=3)["json"]))
        self.assertTrue(ep.validate_dedicated(ep.build_dedicated("cw", min_replicas=0)["json"]))

    def test_cost_uses_4_70_per_gpu_hour(self):
        self.assertIn("$4.70/hour", ep.cost(1, 1))
        self.assertIn("$112.80/day", ep.cost(1, 1))
        self.assertIn("$9.40/hour", ep.cost(2, 1))

    def test_serverless_lora_shape(self):
        req = ep.build_serverless_lora("ftjob-1", "ftckpt-9")
        self.assertEqual(req["url"], "https://api.tokenfactory.nebius.com/v0/models")
        self.assertEqual(req["json"]["source"], "ftjob-1:ftckpt-9")

    def test_curl_never_contains_a_key(self):
        text = ep.curl(ep.build_dedicated("cw"))
        self.assertIn("$NEBIUS_API_KEY", text)


class GoRefusal(unittest.TestCase):
    def sender(self, *a):
        self.sent.append(a)
        return {"endpoint": {"id": "e1", "routing_key": "dedicated/x"}}

    def setUp(self):
        self.sent = []

    def run_main(self, argv, env):
        return quiet(ep.main, argv, env=env, sender=self.sender)

    def test_gate(self):
        self.assertFalse(ep.gate(False, {"CONFIRM_ENDPOINT": "yes"})[0])
        self.assertFalse(ep.gate(True, {})[0])
        self.assertFalse(ep.gate(True, {"CONFIRM_ENDPOINT": "YES please"})[0])
        self.assertTrue(ep.gate(True, {"CONFIRM_ENDPOINT": "yes"})[0])

    def test_dry_run_sends_nothing(self):
        code, out = self.run_main(["--custom-weights-id", "cw"], {"CONFIRM_ENDPOINT": "yes"})
        self.assertEqual((code, self.sent), (0, []))
        self.assertIn("needs Ansor's approval", out)

    def test_go_without_confirm_refuses(self):
        code, out = self.run_main(["--custom-weights-id", "cw", "--go"], {})
        self.assertEqual((code, self.sent), (1, []))
        self.assertIn("REFUSED", out)
        self.assertIn("needs Ansor's approval", out)

    def test_go_with_confirm_but_no_weights_refuses(self):
        code, out = self.run_main(["--go"], {"CONFIRM_ENDPOINT": "yes", "NEBIUS_API_KEY": "k"})
        self.assertEqual((code, self.sent), (1, []))

    def test_go_with_confirm_and_weights_sends_once(self):
        code, out = self.run_main(["--custom-weights-id", "cw", "--go"], {"CONFIRM_ENDPOINT": "yes", "NEBIUS_API_KEY": "k"})
        self.assertEqual(code, 0)
        self.assertEqual(len(self.sent), 1)
        self.assertIn("DELETE", out)


class CheckpointPaths(unittest.TestCase):
    def test_job_id_from_record_or_arg(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(dl.resolve_job_id(None, d))
            (Path(d) / "data/runs").mkdir(parents=True)
            (Path(d) / "data/runs/train_job.json").write_text(json.dumps({"job_id": "ftjob-rec"}))
            self.assertEqual(dl.resolve_job_id(None, d), "ftjob-rec")
            self.assertEqual(dl.resolve_job_id("ftjob-arg", d), "ftjob-arg")

    def test_no_job_exits_gracefully_without_network(self):
        with tempfile.TemporaryDirectory() as d:
            code, out = quiet(dl.main, ["--root", d])
        self.assertEqual(code, 2)
        self.assertIn("no job yet", out)

    def test_checkpoint_dir_and_bad_ids(self):
        self.assertEqual(dl.checkpoint_dir(Path("/r"), "ftjob-1"), Path("/r/data/checkpoints/ftjob-1"))
        for bad in ("", "..", "a/b", "x\\y", None):
            with self.assertRaises(ValueError):
                dl.checkpoint_dir(Path("/r"), bad)

    def test_local_name_strips_checkpoint_prefix_and_traversal(self):
        self.assertEqual(dl.local_name("ckpt-1/adapter_config.json", "ckpt-1"), Path("adapter_config.json"))
        self.assertEqual(dl.local_name("ckpt-1/sub/a.bin", "ckpt-1"), Path("sub/a.bin"))
        self.assertEqual(dl.local_name("../../etc/passwd", "ckpt-1"), Path("etc/passwd"))
        with self.assertRaises(ValueError):
            dl.local_name("ckpt-1/", "ckpt-1")

    def test_pick_final_is_highest_step(self):
        cks = [{"id": "a", "step_number": 10}, {"id": "c", "step_number": 30}, {"id": "b", "step_number": 20}]
        self.assertEqual(dl.pick_final(cks)["id"], "c")
        self.assertIsNone(dl.pick_final([]))

    def test_verify_adapter(self):
        with tempfile.TemporaryDirectory() as d:
            ok, info, problems = dl.verify_adapter(d)
            self.assertFalse(ok)
            write_adapter(Path(d))
            ok, info, problems = dl.verify_adapter(d)
            self.assertTrue(ok, problems)
            self.assertEqual((info["r"], info["n_tensors"]), (16, 2))
        with tempfile.TemporaryDirectory() as d:
            write_adapter(Path(d), r=32)
            ok, info, problems = dl.verify_adapter(d)
            self.assertTrue(ok)
            self.assertTrue(any(p.startswith("warn:") for p in problems))
        with tempfile.TemporaryDirectory() as d:
            write_adapter(Path(d))
            (Path(d) / "adapter_model.safetensors").write_bytes(b"\xff" * 16)
            self.assertFalse(dl.verify_adapter(d)[0])

    def test_tar_archive_is_unpacked_and_found(self):
        with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory() as out:
            write_adapter(Path(src) / "final")
            with tarfile.open(Path(out) / "adapter.tar.gz", "w:gz") as t:
                t.add(Path(src) / "final", arcname="final")
            self.assertEqual(dl.unpack_archives(out), ["adapter.tar.gz"])
            ok, info, _ = dl.verify_adapter(out)
            self.assertTrue(ok)
            self.assertTrue(info["adapter_dir"].endswith("final"))

    def test_weights_are_gitignored(self):
        with tempfile.TemporaryDirectory() as d:
            dl.ignore_weights(d)
            self.assertEqual((Path(d) / "data/checkpoints/.gitignore").read_text().splitlines()[-1], "*")


@unittest.skipIf(modal_app is None, "modal not installed")
class ModalHelpers(unittest.TestCase):
    def test_base_follows_from_checkpoint(self):
        self.assertEqual(modal_app.base_for({"type": "hf", "repo": "nvidia/Qwen3-Nemotron-32B-RLBFF"})[0],
                         "nvidia/Qwen3-Nemotron-32B-RLBFF")
        self.assertEqual(modal_app.base_for(None)[0], "Qwen/Qwen3-32B")  # --plain-qwen
        with self.assertRaises(ValueError):
            modal_app.base_for({"repo": "someone/else"})

    def test_vllm_command(self):
        cfg = modal_app.serving_config({"job_id": "j", "model": "Qwen/Qwen3-32B",
                                        "from_checkpoint": {"type": "hf", "repo": "nvidia/Qwen3-Nemotron-32B-RLBFF"}},
                                       {"r": 16, "base_model_name_or_path": "Qwen/Qwen3-32B"})
        cmd = " ".join(modal_app.vllm_command(cfg))
        for part in ("serve nvidia/Qwen3-Nemotron-32B-RLBFF", "--enable-lora", "--max-lora-rank 16",
                     "--max-model-len 16384", "--lora-modules trialmatch=/adapters/trialmatch", "--max-logprobs 20"):
            self.assertIn(part, cmd)
        with self.assertRaises(ValueError):
            modal_app.serving_config({"from_checkpoint": None}, {"r": 64})

    def test_label_confidence(self):
        def tok(t, p=0.99, alts=()):
            return {"token": t, "logprob": math.log(p), "top_logprobs": [{"token": a, "logprob": math.log(q)} for a, q in alts]}
        seq = [tok('{"'), tok("relevant"), tok('":'), tok(" true"), tok(', "'), tok("label"), tok('":'), tok(' "'),
               tok("ex", 0.7, [("ex", 0.7), ("el", 0.2), ("not", 0.1)]), tok('cluded"}')]
        r = modal_app.label_confidence(seq)
        self.assertEqual(r["label"], "excluded")
        self.assertAlmostEqual(r["p"], 0.7, places=3)
        merged = seq[:7] + [tok(' "not', 0.6, [(' "not', 0.6), (' "el', 0.4)]), tok('_relevant"}')]
        self.assertEqual(modal_app.label_confidence(merged)["label"], "not_relevant")
        self.assertIsNone(modal_app.label_confidence([tok("no json")]))


if __name__ == "__main__":
    unittest.main()
