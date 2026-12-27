#!/usr/bin/env python3
"""Exercise exact-commit candidate policy and fail-closed archive verification offline."""
import copy
import hashlib
import io
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("release_candidate", Path(__file__).with_name("release-candidate.py"))
candidate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(candidate)
SHA = "a" * 40
VERSION = "1.0.1"
RUN = 100
REPO = 123
WORKFLOW_ID = 456


def run():
    return {"id": RUN, "workflow_id": WORKFLOW_ID, "path": candidate.WORKFLOW,
            "head_sha": SHA, "head_branch": "codex/next-tauri-release", "event": "workflow_dispatch",
            "status": "completed", "conclusion": "success", "repository": {"id": REPO},
            "head_repository": {"id": REPO}}


def jobs():
    return [{"name": j, "status": "completed", "conclusion": "success"} for j in sorted(candidate.REQUIRED_JOBS)] + [
        {"name": j, "status": "completed", "conclusion": "skipped"} for j in sorted(candidate.SKIPPED_JOBS)]


def artifacts():
    names = {candidate.package_name(t) for t in candidate.PLATFORMS} | {candidate.web_name(v) for v in candidate.WEB}
    return [{"name": name, "expired": False, "id": idx + 1, "digest": "sha256:" + "b"*64,
             "size_in_bytes": 100, "workflow_run": {"id": RUN, "head_sha": SHA,
             "head_branch": run()["head_branch"], "repository_id": REPO, "head_repository_id": REPO}}
            for idx, name in enumerate(sorted(names))]


class CandidatePolicy(unittest.TestCase):
    def test_repo_branch_event_and_exact_sha(self):
        self.assertTrue(candidate.trusted_run(run(), REPO, SHA, WORKFLOW_ID))
        for key, bad in (("head_sha", "c"*40), ("workflow_id", 999), ("event", "pull_request"),
                         ("path", ".github/workflows/evil.yml"), ("head_branch", "attacker"),
                         ("head_repository", {"id": 999}), ("repository", {"id": 999}),
                         ("status", "in_progress"), ("conclusion", "failure")):
            with self.subTest(key=key):
                modified = run(); modified[key] = bad
                self.assertFalse(candidate.trusted_run(modified, REPO, SHA, WORKFLOW_ID))

    def test_full_candidate_gate_not_a_release_or_partial_matrix(self):
        self.assertTrue(candidate.full_job_success(jobs()))
        for i in range(len(jobs())):
            with self.subTest(missing=jobs()[i]["name"]):
                self.assertFalse(candidate.full_job_success(jobs()[:i] + jobs()[i+1:]))
        for outcome in ("skipped", "failure", "cancelled"):
            data = jobs(); data[0]["conclusion"] = outcome
            self.assertFalse(candidate.full_job_success(data))
        data = jobs(); data[-1]["conclusion"] = "success"
        self.assertFalse(candidate.full_job_success(data))

    def test_artifacts_require_six_exact_complete_provenanced_digests(self):
        self.assertEqual(candidate.artifact_plan(artifacts(), run(), REPO, SHA, VERSION)["run_id"], RUN)
        with self.assertRaises(ValueError):
            candidate.artifact_plan(artifacts()[:-1], run(), REPO, SHA, VERSION)
        for override in ({"expired": True}, {"digest": None}, {"size_in_bytes": 0},
                         {"workflow_run": {"id": RUN+1}}, {"id": 2}):
            with self.subTest(override=override):
                data = artifacts(); data[0].update(override)
                with self.assertRaises(ValueError):
                    candidate.artifact_plan(data, run(), REPO, SHA, VERSION)

    def test_resolve_skips_untrusted_or_incomplete_runs(self):
        class API:
            def __init__(self, ready): self.ready = ready
            def json(self, path):
                if path == "/workflows/next-tauri-release.yml": return {"id": WORKFLOW_ID}
                if "/runs?" in path: return {"workflow_runs": [dict(run(), event="push"), run()]}
                if path.endswith("jobs?filter=latest&per_page=100"): return {"jobs": jobs() if self.ready else jobs()[:-1]}
                if path.endswith("artifacts?per_page=100"): return {"artifacts": artifacts()}
                raise AssertionError(path)
        self.assertIsNone(candidate.resolve(API(False), REPO, SHA, VERSION))
        self.assertEqual(candidate.resolve(API(True), REPO, SHA, VERSION)["commit"], SHA)

    def test_receipts_bind_all_web_bytes_and_variant(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root); source = root/"src"; source.mkdir()
            (source/"index.html").write_text("<html/>")
            (source/"asset").write_bytes(b"abc")
            (source/"mootool-frontend-variant.json").write_text(json.dumps({"schema": 1, "variant": "macos"}))
            with self.assertRaises(ValueError):
                candidate.stage_web(source, root/"wrong-variant", "desktop", SHA, VERSION, RUN)
            stage = root/"stage"; out = root/"out"
            candidate.stage_web(source, stage, "macos", SHA, VERSION, RUN)
            candidate.restore_web(stage, out, "macos", SHA, VERSION, RUN)
            self.assertEqual((out/"asset").read_bytes(), b"abc")
            with self.assertRaises(ValueError):
                candidate.restore_web(stage, out, "desktop", SHA, VERSION, RUN)
            with self.assertRaises(ValueError):
                candidate.verify_receipt(stage, "web", "macos", "c"*40, VERSION, RUN)
            (stage/"dist"/"asset").write_bytes(b"bad")
            with self.assertRaises(ValueError):
                candidate.verify_receipt(stage, "web", "macos", SHA, VERSION, RUN)

    def test_stage_exact_platform_files_and_tamper(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root); stage = root/"artifacts"; stage.mkdir()
            for target, (_, _, suffixes) in candidate.PLATFORMS.items():
                native = root/target; native.mkdir()
                for suffix in suffixes: (native/("native-"+suffix)).write_bytes(b"fixture")
                destination = stage/candidate.package_name(target)
                candidate.stage_bundle(native, destination, target, SHA, VERSION, RUN)
            candidate.verify_bundles(stage, SHA, VERSION, RUN)
            target = "darwin-aarch64"; folder = stage/candidate.package_name(target)
            file = folder/next(iter(candidate.package_files(VERSION, target)))
            file.write_bytes(b"corrupt")
            with self.assertRaises(ValueError):
                candidate.verify_bundles(stage, SHA, VERSION, RUN)

    def test_safe_flat_archive_rejects_traversal_symlink_and_extra(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            for idx, name in enumerate(("evil", "../allowed", "nested/allowed")):
                path = root/f"bad{idx}.zip"
                with zipfile.ZipFile(path, "w") as z: z.writestr(name, b"x")
                with self.assertRaises(ValueError):
                    candidate.extract_flat(path, root/f"out{idx}", {"allowed"})
            path = root/"link.zip"
            info = zipfile.ZipInfo("allowed"); info.create_system = 3; info.external_attr = 0o120777 << 16
            with zipfile.ZipFile(path, "w") as z: z.writestr(info, b"elsewhere")
            with self.assertRaises(ValueError):
                candidate.extract_flat(path, root/"link-out", {"allowed"})

    def test_api_download_detects_archive_digest_and_size_mismatch(self):
        class TestAPI(candidate.API):
            def __init__(self, payload): self.payload = payload
            def open(self, path): return io.BytesIO(self.payload)
        payload = b"zip fixture"
        artifact = {"id": 1, "size_in_bytes": len(payload), "digest": "sha256:"+hashlib.sha256(payload).hexdigest()}
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            TestAPI(payload).download(artifact, root/"valid")
            self.assertEqual((root/"valid").read_bytes(), payload)
            for name, body in (("long",payload+b"!"), ("short",payload[:-1]), ("tampered",b"!" + payload[1:])):
                with self.assertRaises(ValueError):
                    TestAPI(body).download(artifact, root/name)

    def test_download_verified_receipts_with_exact_artifact_set(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root); payloads = {}
            plan = candidate.artifact_plan(artifacts(), run(), REPO, SHA, VERSION)
            for target in candidate.PLATFORMS:
                name = candidate.package_name(target); source = root/name; source.mkdir()
                files = candidate.package_files(VERSION, target)
                for file in files: (source/file).write_bytes(b"verified package")
                candidate.write_receipt(source, "bundle", target, SHA, VERSION, RUN, files)
                archive = root/(name+".zip")
                with zipfile.ZipFile(archive, "w") as z:
                    for file in files | {candidate.RECEIPT}: z.write(source/file, file)
                data = archive.read_bytes()
                art = plan["artifacts"][name]; art["digest"] = "sha256:"+hashlib.sha256(data).hexdigest(); art["size_in_bytes"] = len(data)
                payloads[art["id"]] = data
            class API:
                def download(self, artifact, dest):
                    dest.write_bytes(payloads[artifact["id"]])
            candidate.download(API(), plan, SHA, VERSION, root/"out")
            candidate.verify_bundles(root/"out", SHA, VERSION, RUN)
            invalid = copy.deepcopy(plan); invalid["commit"] = "b"*40
            with self.assertRaises(ValueError):
                candidate.download(API(), invalid, SHA, VERSION, root/"out-invalid")


if __name__ == "__main__":
    unittest.main(verbosity=2)
