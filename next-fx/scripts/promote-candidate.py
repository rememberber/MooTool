#!/usr/bin/env python3
"""Trusted runner only. No builds or private signing material. Stage drafts, never publish."""
import argparse, base64, hashlib, importlib.util, json, os, pathlib, re, shutil, stat, subprocess, tempfile, urllib.parse, zipfile

HERE = pathlib.Path(__file__).resolve().parent
def module(filename):
    spec = importlib.util.spec_from_file_location(filename, HERE / (filename + ".py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m
evidence = module("candidate-evidence")
collector = module("collect-update-manifest")
REPO = evidence.REPO
WORKFLOW = evidence.WORKFLOW
PIN = HERE.parent / "src/main/resources/next-fx-update-public-key.txt"
MANIFEST = "next-fx-update-manifest.txt"
MAX_ZIP = 1100 * 1024 * 1024
require = evidence.require

def api(resource):
    return json.loads(subprocess.check_output(["gh", "api", resource], timeout=60))

def checked_run(run, workflow, commit):
    require(run.get("head_sha") == commit and run.get("head_repository", {}).get("full_name") == REPO
            and run.get("repository", {}).get("full_name") == REPO
            and run.get("workflow_id") == workflow.get("id") and workflow.get("path") == WORKFLOW
            and run.get("path", "").split("@")[0] == WORKFLOW
            and run.get("event") in ("push", "workflow_dispatch")
            and run.get("head_branch") in ("master", "develop", "codex/fx-precision-workspace")
            and run.get("status") == "completed" and run.get("conclusion") == "success",
            "Only exact successful same-repository trusted hosted runs accepted; ARM fallback is manual fail-closed")

def artifact(artifacts, name, run):
    matches = [x for x in artifacts if x.get("name") == name]
    require(len(matches) == 1, "Missing or duplicate artifact " + name)
    a = matches[0]
    require(type(a.get("id")) is int and a["id"] > 0 and not a.get("expired")
            and re.fullmatch(r"sha256:[0-9a-f]{64}", a.get("digest", ""))
            and a.get("workflow_run", {}).get("id") == run["id"]
            and a.get("workflow_run", {}).get("head_sha") == run["head_sha"]
            and type(a.get("size_in_bytes")) is int and 0 < a["size_in_bytes"] <= MAX_ZIP,
            "Invalid artifact metadata " + name)
    return a

def download(a, path):
    with path.open("xb") as out:
        subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{a['id']}/zip"], stdout=out,
                       check=True, timeout=600)
    require(path.stat().st_size <= MAX_ZIP and collector.digest(path, "sha256") == a["digest"][7:],
            "Artifact archive SHA256 mismatch")

def zip_entries(z):
    rows = z.infolist()
    names = [x.filename for x in rows]
    require(len(rows) <= 2048 and len(names) == len(set(names)), "Duplicate or excessive ZIP paths")
    for x in rows:
        kind = stat.S_IFMT(x.external_attr >> 16)
        p = pathlib.PurePosixPath(x.filename)
        require(not p.is_absolute() and ".." not in p.parts and "\\" not in x.filename
                and kind in (0, stat.S_IFREG, stat.S_IFDIR) and not (x.flag_bits & 1),
                "Unsafe ZIP entry")
    return {x.filename: x for x in rows if not x.is_dir()}

def read_report(path):
    with zipfile.ZipFile(path) as z:
        entries = zip_entries(z)
        matches = [n for n in entries if n == "candidate-evidence.json"]
        require(len(matches) == 1 and entries[matches[0]].file_size <= 4*1024*1024, "Missing compact evidence")
        return json.loads(z.read(matches[0]))

def extract_media(path, root, candidate):
    root.mkdir()
    expected = {f["name"]: f["bytes"] for f in candidate["files"]}
    with zipfile.ZipFile(path) as z:
        entries = zip_entries(z)
        require(set(entries) == set(expected) | {"candidate-provenance.json"}, "Wrong media ZIP contents")
        p = entries["candidate-provenance.json"]
        require(p.file_size <= 32768 and json.loads(z.read(p)) == candidate, "Media/report provenance mismatch")
        (root / p.filename).write_bytes(z.read(p))
        for name, length in expected.items():
            require(entries[name].file_size == length and length <= collector.MAX_ARCHIVE, "Wrong media ZIP size")
            with z.open(entries[name]) as src, (root / name).open("xb") as out:
                shutil.copyfileobj(src, out, 1024*1024)

def get_candidates(run_id, commit, version, root):
    require(re.fullmatch(r"[0-9a-f]{40}", commit) and re.fullmatch(r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})", version),
            "Invalid exact candidate identity")
    run = api(f"repos/{REPO}/actions/runs/{run_id}")
    require(run.get("id") == run_id, "Wrong run")
    checked_run(run, api(f"repos/{REPO}/actions/workflows/next-fx-ci.yml"), commit)
    jobs = api(f"repos/{REPO}/actions/runs/{run_id}/attempts/{run['run_attempt']}/jobs?per_page=100")
    artifacts = api(f"repos/{REPO}/actions/runs/{run_id}/artifacts?per_page=100")
    require(jobs["total_count"] == len(jobs["jobs"]) == 4
            and artifacts["total_count"] == len(artifacts["artifacts"]) == 8, "Unexpected or incomplete matrix")
    candidates = []
    for label in evidence.PLATFORMS:
        def fetch(kind):
            a = artifact(artifacts["artifacts"], f"next-fx-{kind}-{label}-{commit}", run)
            z = root / f"{kind}-{label}.zip"; download(a, z); return z
        checks = fetch("checks")
        report = read_report(checks); checks.unlink()
        candidate = evidence.validate(report, run, jobs["jobs"], artifacts["artifacts"], commit, version, label)
        media = fetch("media")
        destination = root / label
        extract_media(media, destination, candidate); media.unlink()
        candidates.append(destination)
    return candidates

def verify_signature(body, signature, pin, root):
    require(len(signature) == 64 and 0 < len(body) <= 8192, "Invalid signature/manifest size")
    der = base64.b64decode(pin.strip(), validate=True)
    require(len(der) == 44 and der[:12].hex() == "302a300506032b6570032100", "Wrong Ed25519 public key")
    pub = root / "pin.der"; msg = root / "signed-body"; sig = root / "signature"
    pub.write_bytes(der); msg.write_bytes(body); sig.write_bytes(signature)
    subprocess.run(["java", str(HERE / "VerifyPromotionSignature.java"), str(pub), str(msg), str(sig)], check=True)

def verify_tag_target(tag, commit):
    refs = api(f"repos/{REPO}/git/matching-refs/tags/{tag}")
    exact = [r for r in refs if r.get("ref") == "refs/tags/" + tag]
    require(len(exact) <= 1, "Ambiguous tag")
    if not exact:
        return
    obj = exact[0]["object"]
    for _ in range(8):
        require(re.fullmatch(r"[0-9a-f]{40}", obj.get("sha", "")), "Invalid tag object")
        if obj.get("type") == "commit":
            require(obj["sha"] == commit, "Existing tag points to another commit")
            return
        require(obj.get("type") == "tag", "Wrong tag object type")
        obj = api(f"repos/{REPO}/git/tags/{obj['sha']}")["object"]
    raise ValueError("Excessive annotated tag nesting")

def stage(draft_id, commit, version, files):
    tag = "next-fx-v" + version
    resource = f"repos/{REPO}/releases/{draft_id}"
    def get():
        verify_tag_target(tag, commit)
        release = api(resource)
        require(release.get("id") == draft_id and release.get("draft") is True
                and release.get("tag_name") == tag and release.get("target_commitish") == commit
                and not release.get("prerelease"), "Wrong existing draft or exact target")
        require(len(release.get("assets", [])) <= len(files), "Unexpected draft assets")
        return release
    expected = {p.name: (p.stat().st_size, "sha256:" + collector.digest(p, "sha256")) for p in files}
    def check_assets(release):
        found = {}
        for a in release["assets"]:
            name = a.get("name")
            require(name in expected and name not in found and a.get("state") == "uploaded"
                    and (a.get("size"), a.get("digest")) == expected[name], "Existing draft asset differs")
            found[name] = a
        return found
    for p in files:
        found = check_assets(get())
        if p.name not in found:
            # Address the exact checked draft ID, never a tag lookup or clobber.
            url = f"https://uploads.github.com/repos/{REPO}/releases/{draft_id}/assets?name=" + urllib.parse.quote(p.name)
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--max-time", "590",
                            "--request", "POST", "--config", "-",
                            "--header", "Content-Type: application/octet-stream",
                            "--data-binary", "@" + str(p), url], check=True, timeout=600,
                           stdout=subprocess.DEVNULL, input=('header = "Authorization: Bearer ' + os.environ["GH_TOKEN"] + '"\n').encode())
    require(set(check_assets(get())) == set(expected), "Draft staging incomplete")
    print("Verified existing draft assets; nothing published.")

def main():
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=("prepare", "stage"))
    p.add_argument("--run-id", type=int, required=True); p.add_argument("--commit", required=True)
    p.add_argument("--version", required=True); p.add_argument("--output", type=pathlib.Path)
    p.add_argument("--draft-id", type=int); p.add_argument("--manifest-b64"); p.add_argument("--signature-b64")
    a = p.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        root = pathlib.Path(temp)
        candidates = get_candidates(a.run_id, a.commit, a.version, root)
        body = collector.collect(a.version, a.commit, candidates)
        # Pin is from trusted workflow checkout AND exact candidate commit, never from artifacts.
        remote = api(f"repos/{REPO}/contents/next-fx/src/main/resources/next-fx-update-public-key.txt?ref={a.commit}")
        pin = PIN.read_bytes()
        require(remote.get("encoding") == "base64" and base64.b64decode(remote["content"]).strip() == pin.strip(),
                "Candidate and trusted workflow public pins differ")
        if a.mode == "prepare":
            require(a.output is not None and a.draft_id is None and a.manifest_b64 is None and a.signature_b64 is None, "Prepare only")
            a.output.mkdir()
            (a.output / MANIFEST).write_bytes(body)
            print("Unsigned canonical manifest; no release mutation")
        else:
            require(a.output is None and a.draft_id and a.manifest_b64 and a.signature_b64, "Explicit stage authorization fields missing")
            supplied = base64.b64decode(a.manifest_b64, validate=True)
            signature = base64.b64decode(a.signature_b64, validate=True)
            require(supplied == body, "Supplied manifest differs from regenerated exact candidate bytes")
            verify_signature(body, signature, pin, root)
            manifest = root / MANIFEST; manifest.write_bytes(body)
            sig = root / (MANIFEST + ".sig"); sig.write_bytes(signature)
            files = [p for folder in candidates for p in folder.iterdir() if p.name != "candidate-provenance.json"]
            stage(a.draft_id, a.commit, a.version, files + [manifest, sig])
if __name__ == "__main__":
    main()
