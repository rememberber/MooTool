#!/usr/bin/env python3
"""Release artifacts are reusable only from a complete, trusted, exact-commit candidate."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile

PRODUCT = "next-tauri"
WORKFLOW = ".github/workflows/next-tauri-release.yml"
REPOSITORY = "rememberber/MooTool"
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
VERSION = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?\Z")
BRANCH = re.compile(r"(?:master|main|develop(?:-[A-Za-z0-9._/-]+)?|codex/[A-Za-z0-9._/-]+)\Z")
MAX_ARCHIVE = 1024**3
RECEIPT = "candidate-receipt.json"
PLATFORMS = {
    "darwin-x86_64": ("macOS-x64", "macos", ("mac-x64.dmg", "mac-x64.app.tar.gz", "mac-x64.app.tar.gz.sig")),
    "darwin-aarch64": ("macOS-arm64", "macos", ("mac-arm64.dmg", "mac-arm64.app.tar.gz", "mac-arm64.app.tar.gz.sig")),
    "windows-x86_64": ("Windows-x64", "desktop", ("win-x64-setup.exe", "win-x64-setup.exe.sig")),
    "linux-x86_64": ("Linux-x64", "desktop", ("linux-x64.AppImage", "linux-x64.AppImage.sig", "linux-x64.deb", "linux-x64.deb.sig")),
}
WEB = {"macos", "desktop"}
REQUIRED_JOBS = {
    "Validate independent release", "Resolve exact release candidate", "Check shared frontend",
    "Frontend (macos)", "Frontend (desktop)", "Intel Mac strict checks", "Release candidate ready",
    *(f"Bundle ({details[0]})" for details in PLATFORMS.values()),
}
SKIPPED_JOBS = {"Verify and publish independent release", "promote"}


def positive(value):
    return type(value) is int and value > 0


def safe_identity(sha, version, run_id):
    if not SHA.fullmatch(sha) or not VERSION.fullmatch(version) or not positive(run_id):
        raise ValueError("Invalid commit, version or run ID")


def package_name(target):
    return f"MooTool-Next-Tauri-{target}"


def web_name(variant):
    return f"MooTool-Tauri-Web-{variant}"


def package_files(version, target):
    return {f"MooTool-Next-Tauri-{version}-{suffix}" for suffix in PLATFORMS[target][2]}


def digest_file(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Non-regular artifact file: {path.name}")
    size = path.stat().st_size
    if size > MAX_ARCHIVE:
        raise ValueError("Artifact file exceeds size bound")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return {"size": size, "sha256": digest.hexdigest()}


def write_receipt(folder, kind, variant, commit, version, run_id, files):
    safe_identity(commit, version, run_id)
    value = {"schema": 1, "product": PRODUCT, "kind": kind, "target": variant,
             "commit": commit, "version": version, "run_id": run_id,
             "files": {name: digest_file(folder / name) for name in sorted(files)}}
    if sum(item["size"] for item in value["files"].values()) > MAX_ARCHIVE:
        raise ValueError("Artifact exceeds size bound")
    (folder / RECEIPT).write_text(json.dumps(value, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")


def regular_tree(folder):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Expected an artifact directory")
    files = set()
    for p in folder.rglob("*"):
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise ValueError("Artifact contains an unsafe filesystem entry")
        if p.is_file():
            files.add(p.relative_to(folder).as_posix())
    if len(files) > 5000:
        raise ValueError("Artifact contains too many files")
    return files


def verify_receipt(folder, kind, variant, commit, version, run_id):
    safe_identity(commit, version, run_id)
    files = regular_tree(folder)
    path = folder / RECEIPT
    if RECEIPT not in files or path.stat().st_size > 1024 * 1024:
        raise ValueError("Missing or oversized artifact receipt")
    record = json.loads(path.read_text(encoding="utf-8"))
    expected = {"schema": 1, "product": PRODUCT, "kind": kind, "target": variant,
                "commit": commit, "version": version, "run_id": run_id}
    if any(record.get(k) != v for k, v in expected.items()) or set(record) != set(expected) | {"files"}:
        raise ValueError("Artifact receipt identity is not the requested commit/version/target/run")
    payload = files - {RECEIPT}
    if kind == "bundle":
        if payload != package_files(version, variant):
            raise ValueError("Missing or unexpected platform bundle files")
    elif kind == "web":
        if "dist/index.html" not in payload or not all(name.startswith("dist/") for name in payload):
            raise ValueError("Frontend artifact has invalid contents")
        verify_frontend_variant(folder / "dist", variant)
    else:
        raise ValueError("Unknown artifact kind")
    if set(record["files"]) != payload:
        raise ValueError("Receipt and actual file list differ")
    if sum((folder / name).stat().st_size for name in payload) > MAX_ARCHIVE:
        raise ValueError("Artifact exceeds size bound")
    if any(record["files"][name] != digest_file(folder / name) for name in payload):
        raise ValueError("Artifact bytes differ from receipt")
    return record


def stage_bundle(source, destination, target, commit, version, run_id):
    # Tauri's actual native filenames vary; classify only the supported 5 updater types.
    allowed = package_files(version, target)
    # Ignore the unpacked .app itself (which may contain platform symlinks).
    # Only files immediately under Tauri's selected bundle directories matter.
    if source.is_symlink() or not source.is_dir():
        raise ValueError("Missing native bundle directory")
    source_files = []
    for directory in source.iterdir():
        if directory.name not in {"macos", "dmg", "nsis", "appimage", "deb"}:
            # Flat fixture layout is also accepted; no recursion into app trees.
            if directory.is_file() and not directory.is_symlink():
                source_files.append(directory)
            continue
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError("Unsafe native bundle directory")
        for file in directory.iterdir():
            if file.is_file() and not file.is_symlink():
                source_files.append(file)
    destination.mkdir(parents=True, exist_ok=False)
    patterns = (".app.tar.gz.sig", ".app.tar.gz", "-setup.exe.sig", "-setup.exe",
                ".AppImage.sig", ".AppImage", ".deb.sig", ".deb", ".dmg")
    for out in sorted(allowed):
        suffix = next((ext for ext in patterns if out.endswith(ext)), None)
        if suffix is None:
            raise ValueError("Unknown bundle type")
        matches = [p for p in source_files if p.name.endswith(suffix)]
        if len(matches) != 1 or not matches[0].stat().st_size:
            raise ValueError(f"Expected exactly one nonempty {suffix} bundle")
        shutil.copyfile(matches[0], destination / out)
    write_receipt(destination, "bundle", target, commit, version, run_id, allowed)


def verify_frontend_variant(source, variant):
    marker = source / "mootool-frontend-variant.json"
    if marker.is_symlink() or not marker.is_file() or marker.stat().st_size > 1024:
        raise ValueError("Missing frontend variant marker")
    if json.loads(marker.read_text(encoding="utf-8")) != {"schema": 1, "variant": variant}:
        raise ValueError("Frontend was compiled for the wrong OCR variant")


def stage_web(source, destination, variant, commit, version, run_id):
    files = regular_tree(source)
    verify_frontend_variant(source, variant)
    if "index.html" not in files:
        raise ValueError("Missing frontend entry point")
    destination.mkdir(parents=True, exist_ok=False)
    shutil.copytree(source, destination / "dist")
    write_receipt(destination, "web", variant, commit, version, run_id, {"dist/" + f for f in files})


def restore_web(source, destination, variant, commit, version, run_id):
    verify_receipt(source, "web", variant, commit, version, run_id)
    if destination.exists():
        raise ValueError("Refusing to overwrite a preexisting frontend")
    shutil.copytree(source / "dist", destination)


def verify_bundles(folder, commit, version, run_id):
    if {p.name for p in folder.iterdir()} != {package_name(t) for t in PLATFORMS}:
        raise ValueError("Missing, extra or mixed platform artifacts")
    for target in PLATFORMS:
        verify_receipt(folder / package_name(target), "bundle", target, commit, version, run_id)


def trusted_run(run, repo_id, sha, workflow_id):
    return (
        positive(run.get("id")) and run.get("workflow_id") == workflow_id
        and run.get("path") == WORKFLOW and run.get("head_sha") == sha
        and BRANCH.fullmatch(run.get("head_branch") or "") is not None
        and run.get("event") == "workflow_dispatch" and run.get("status") == "completed"
        and run.get("conclusion") == "success"
        and (run.get("repository") or {}).get("id") == repo_id
        and (run.get("head_repository") or {}).get("id") == repo_id
    )


def full_job_success(jobs):
    names = {job.get("name") for job in jobs}
    # GitHub may call the skipped reusable promotion job by its child name.
    skipped = {job.get("name") for job in jobs if job.get("conclusion") == "skipped"}
    expected_skipped = SKIPPED_JOBS | {"promote / Promote published Tauri release"}
    return (
        len(jobs) == len(names) and REQUIRED_JOBS <= names and skipped <= expected_skipped
        and "Verify and publish independent release" in skipped
        and ("promote" in skipped or "promote / Promote published Tauri release" in skipped)
        and names == REQUIRED_JOBS | skipped
        and all(job.get("status") == "completed" and (
            job.get("conclusion") == ("success" if job["name"] in REQUIRED_JOBS else "skipped")
        ) for job in jobs)
    )


def artifact_plan(artifacts, run, repo_id, sha, version):
    expected = {package_name(t) for t in PLATFORMS} | {web_name(v) for v in WEB}
    if len(artifacts) != len(expected) or {a.get("name") for a in artifacts} != expected:
        raise ValueError("Incomplete or unexpected candidate artifact set")
    plan = {}
    for a in artifacts:
        source = a.get("workflow_run") or {}
        if (a.get("expired") is not False or not positive(a.get("id"))
                or not DIGEST.fullmatch(a.get("digest") or "") or not positive(a.get("size_in_bytes"))
                or a["size_in_bytes"] > MAX_ARCHIVE
                or source.get("id") != run["id"] or source.get("head_sha") != sha
                or source.get("head_branch") != run["head_branch"]
                or source.get("repository_id") != repo_id or source.get("head_repository_id") != repo_id):
            raise ValueError("Artifact is expired, unverified or from a different run")
        plan[a["name"]] = {key: a[key] for key in ("id", "digest", "size_in_bytes")}
    if len({a["id"] for a in plan.values()}) != len(plan):
        raise ValueError("Duplicate artifact IDs")
    return {"commit": sha, "version": version, "run_id": run["id"], "branch": run["head_branch"], "artifacts": plan}


class API:
    def __init__(self, repo, token):
        if repo != REPOSITORY or not token:
            raise ValueError("Trusted repository and token required")
        self.base = "https://api.github.com/repos/" + repo + "/actions"
        self.token = token

    def open(self, path):
        request = urllib.request.Request(self.base + path, headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"})
        request.add_unredirected_header("Authorization", "Bearer " + self.token)
        response = urllib.request.urlopen(request, timeout=120)
        if urllib.parse.urlsplit(response.geturl()).scheme != "https":
            response.close()
            raise ValueError("Insecure artifact response")
        return response

    def json(self, path):
        with self.open(path) as response:
            return json.load(response)

    def download(self, artifact, destination):
        with self.open(f"/artifacts/{artifact['id']}/zip") as response, destination.open("xb") as output:
            count = 0
            digest = hashlib.sha256()
            while chunk := response.read(1024 * 1024):
                count += len(chunk)
                if count > artifact["size_in_bytes"] or count > MAX_ARCHIVE:
                    raise ValueError("Artifact exceeded declared size")
                digest.update(chunk)
                output.write(chunk)
        if count != artifact["size_in_bytes"] or "sha256:" + digest.hexdigest() != artifact["digest"]:
            raise ValueError("Artifact archive size or SHA-256 differs from GitHub metadata")


def resolve(api, repo_id, sha, version):
    workflow_id = api.json("/workflows/next-tauri-release.yml")["id"]
    query = urllib.parse.urlencode({"head_sha": sha, "status": "success", "event": "workflow_dispatch", "per_page": 100})
    for run in api.json(f"/workflows/{workflow_id}/runs?{query}")["workflow_runs"]:
        if not trusted_run(run, repo_id, sha, workflow_id):
            continue
        jobs = api.json(f"/runs/{run['id']}/jobs?filter=latest&per_page=100")["jobs"]
        if not full_job_success(jobs):
            continue
        artifacts = api.json(f"/runs/{run['id']}/artifacts?per_page=100")["artifacts"]
        try:
            return artifact_plan(artifacts, run, repo_id, sha, version)
        except ValueError:
            print(f"Candidate {run['id']} invalid or expired; considering fallback.", file=sys.stderr)
    return None


def extract_flat(archive, destination, expected):
    with zipfile.ZipFile(archive) as zipped:
        entries = zipped.infolist()
        if len(entries) != len(expected) or {entry.filename for entry in entries} != expected:
            raise ValueError("Archive missing, duplicate or unexpected entries")
        if sum(entry.file_size for entry in entries) > MAX_ARCHIVE:
            raise ValueError("Archive expanded size exceeds bound")
        for entry in entries:
            if (entry.is_dir() or entry.file_size <= 0 or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)
                    or PurePosixPath(entry.filename).name != entry.filename):
                raise ValueError("Unsafe archive entry")
        destination.mkdir(exist_ok=False)
        for entry in entries:
            with zipped.open(entry) as source, (destination / entry.filename).open("xb") as target:
                shutil.copyfileobj(source, target, length=1024 * 1024)


def download(api, plan, sha, version, destination):
    safe_identity(sha, version, plan.get("run_id"))
    if plan.get("commit") != sha or plan.get("version") != version or not BRANCH.fullmatch(plan.get("branch") or ""):
        raise ValueError("Plan not bound to exact commit, version and trusted branch")
    artifacts = plan["artifacts"]
    expected = {package_name(t) for t in PLATFORMS} | {web_name(v) for v in WEB}
    if set(artifacts) != expected or len({a.get("id") for a in artifacts.values()}) != len(expected):
        raise ValueError("Missing or duplicate candidate artifact")
    for a in artifacts.values():
        if not positive(a.get("id")) or not DIGEST.fullmatch(a.get("digest") or "") or not positive(a.get("size_in_bytes")) or a["size_in_bytes"] > MAX_ARCHIVE:
            raise ValueError("Invalid artifact plan")
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise ValueError("Destination must be empty")
    with tempfile.TemporaryDirectory(prefix="mootool-candidate-") as tmp:
        archive = Path(tmp) / "artifact.zip"
        for target in PLATFORMS:
            name = package_name(target)
            api.download(artifacts[name], archive)
            extract_flat(archive, destination / name, package_files(version, target) | {RECEIPT})
            verify_receipt(destination / name, "bundle", target, sha, version, plan["run_id"])
            archive.unlink()
            print(f"Verified {name} from candidate run {plan['run_id']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--run-id", required=True, type=int)
    sub = parser.add_subparsers(dest="command", required=True)
    for name, choices in (("stage-bundle", PLATFORMS), ("stage-web", WEB), ("restore-web", WEB)):
        cmd = sub.add_parser(name)
        cmd.add_argument("--target", required=True, choices=sorted(choices))
        cmd.add_argument("--source", required=True, type=Path)
        cmd.add_argument("--destination", required=True, type=Path)
    cmd = sub.add_parser("verify-bundles")
    cmd.add_argument("--source", required=True, type=Path)
    sub.add_parser("resolve")
    cmd = sub.add_parser("download")
    cmd.add_argument("--destination", required=True, type=Path)
    args = parser.parse_args()
    safe_identity(args.commit, args.version, args.run_id)
    common = (args.commit, args.version, args.run_id)
    if args.command in ("stage-bundle", "stage-web", "restore-web"):
        {"stage-bundle": stage_bundle, "stage-web": stage_web, "restore-web": restore_web}[args.command](args.source, args.destination, args.target, *common)
    elif args.command == "verify-bundles":
        verify_bundles(args.source, *common)
    elif args.command == "resolve":
        try:
            plan = resolve(API(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"]), int(os.environ["GITHUB_REPOSITORY_ID"]), args.commit, args.version)
        except (OSError, ValueError, KeyError, TypeError) as error:
            print(f"Cannot verify candidate ({type(error).__name__}); performing full build.", file=sys.stderr)
            plan = None
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"reused={'true' if plan else 'false'}\n")
            if plan:
                output.write(f"plan={json.dumps(plan, separators=(',', ':'))}\n")
                output.write(f"source-run={plan['run_id']}\n")
        if plan:
            print(f"Reusing exact fully tested candidate {plan['run_id']} for {args.commit}")
    else:
        download(API(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"]), json.loads(os.environ["CANDIDATE_PLAN"]), args.commit, args.version, args.destination)


if __name__ == "__main__":
    main()
