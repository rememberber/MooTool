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

def checked_run(run, workflow, commit, fallback=False):
    require(run.get("head_sha") == commit and run.get("head_repository", {}).get("full_name") == REPO
            and run.get("repository", {}).get("full_name") == REPO
            and run.get("workflow_id") == workflow.get("id") and workflow.get("path") == WORKFLOW
            and run.get("path", "").split("@")[0] == WORKFLOW
            and run.get("event") in ("push", "workflow_dispatch")
            and run.get("head_branch") in ("master", "develop", "codex/fx-precision-workspace")
            and run.get("status") == "completed"
            and run.get("conclusion") in (("failure", "cancelled") if fallback else ("success",)),
            "Only exact same-repository trusted hosted runs accepted")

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

ARM_LABEL = "macos-15"
ARM_ANNOTATIONS = {
    ("failure", "The job was not acquired by Runner of type hosted even after multiple attempts"),
    ("notice", "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times."),
}
ARM_LOGS = {"packaged-p5-workers.txt", "packaged-p6-backup.txt", "packaged-p7-restart.txt", "runtime-inventory.json"}

def verify_local_receipt(receipt, run, jobs, commit, version):
    require(set(receipt) == {"sourceRunId","cancelledArmJobId","acceptance","candidate","testRecords",
                            "testSuites","publicPinDerSha256","logSha256"}, "Unexpected local receipt fields")
    require(receipt["sourceRunId"] == run["id"] and receipt["acceptance"] == "trusted-local-ARM-not-hosted-CI",
            "Incorrect local acceptance source/marker")
    arm = [j for j in jobs if j.get("name") == f"JavaFX checks ({ARM_LABEL})"]
    require(len(arm) == 1 and arm[0].get("id") == receipt["cancelledArmJobId"]
            and arm[0].get("status") == "completed" and arm[0].get("conclusion") == "cancelled"
            and arm[0].get("steps") == [], "ARM job must be cancelled before any steps")
    require(all(j.get("conclusion") == "success" and j.get("status") == "completed" for j in jobs if j is not arm[0]),
            "Another hosted job did not pass")
    # Fetch all annotations; unknown or additional failure reasons must fail closed.
    annotations = api(f"repos/{REPO}/check-runs/{arm[0]['id']}/annotations?per_page=100")
    require(len(annotations) == len(ARM_ANNOTATIONS)
            and {(x.get("annotation_level"),x.get("message")) for x in annotations} == ARM_ANNOTATIONS,
            "No exact official hosted ARM capacity-only evidence")
    candidate = receipt["candidate"]
    evidence.shape(candidate, commit, "macos-arm64", version)
    counts = receipt["testRecords"]
    require(set(counts) == {"tests","failures","errors","skipped"}
            and all(type(v) is int and v >= 0 for v in counts.values())
            and counts["tests"] > counts["skipped"] and counts["errors"] == counts["failures"] == 0
            and type(receipt["testSuites"]) is int and receipt["testSuites"] > 0,
            "Invalid local test evidence")
    require(re.fullmatch(r"[0-9a-f]{64}",receipt["publicPinDerSha256"])
            and set(receipt["logSha256"]) == ARM_LOGS
            and all(re.fullmatch(r"[0-9a-f]{64}",v) for v in receipt["logSha256"].values()),
            "Invalid local pin or native evidence digests")
    return candidate

def exact_draft(draft_id, commit, version):
    tag = "next-fx-v" + version
    verify_tag_target(tag, commit)
    release = api(f"repos/{REPO}/releases/{draft_id}")
    require(release.get("id") == draft_id and release.get("draft") is True
            and release.get("tag_name") == tag and release.get("target_commitish") == commit
            and not release.get("prerelease"), "Wrong existing draft or exact target")
    return release

def download_local_arm(draft_id, commit, version, candidate, destination, prepare):
    release = exact_draft(draft_id, commit, version)
    assets = release.get("assets", [])
    expected = {f["name"]: f for f in candidate["files"]}
    all_media = {f"MooTool-Next-FX-{version}-{platform}{suffix}" for platform, ext in evidence.EXT.items()
                 for suffix in (ext, "-update.zip")}
    allowed = set(expected) if prepare else all_media | {MANIFEST, MANIFEST+".sig"}
    names = [a.get("name") for a in assets]
    require(len(names) == len(set(names)) and set(expected) <= set(names) <= allowed,
            "Draft must contain exactly the two ARM files before prepare, no unexpected assets")
    destination.mkdir()
    for a in assets:
        if a["name"] not in expected: continue
        f = expected[a["name"]]
        require(type(a.get("id")) is int and a["id"] > 0 and a.get("state") == "uploaded"
                and a.get("size") == f["bytes"] and a.get("digest") == "sha256:" + f["sha256"],
                "Local ARM draft metadata differs from accepted receipt")
        path = destination / a["name"]
        with path.open("xb") as out:
            subprocess.run(["gh", "api", "-H", "Accept: application/octet-stream",
                            f"repos/{REPO}/releases/assets/{a['id']}"], stdout=out, check=True, timeout=600)
        require(path.stat().st_size == f["bytes"] and evidence.hashes(path) == (f["sha256"], f["sha512"]),
                "Local ARM draft byte hashes differ from accepted receipt")
    (destination / "candidate-provenance.json").write_text(json.dumps(candidate), encoding="utf8")
    print("Verified trusted local ARM bytes from draft; not hosted CI")

def get_candidates(run_id, commit, version, root, receipt=None, draft_id=None, prepare=True):
    require(re.fullmatch(r"[0-9a-f]{40}", commit) and re.fullmatch(r"(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})", version),
            "Invalid exact candidate identity")
    run = api(f"repos/{REPO}/actions/runs/{run_id}")
    require(run.get("id") == run_id, "Wrong run")
    checked_run(run, api(f"repos/{REPO}/actions/workflows/next-fx-ci.yml"), commit, receipt is not None)
    jobs = api(f"repos/{REPO}/actions/runs/{run_id}/attempts/{run['run_attempt']}/jobs?per_page=100")
    artifacts = api(f"repos/{REPO}/actions/runs/{run_id}/artifacts?per_page=100")
    require(jobs["total_count"] == len(jobs["jobs"]) == 4
            and artifacts["total_count"] == len(artifacts["artifacts"]) == (6 if receipt else 8), "Unexpected or incomplete matrix")
    if receipt:
        require(draft_id and set(a.get("name") for a in artifacts["artifacts"]) ==
                {f"next-fx-{kind}-{label}-{commit}" for label in evidence.PLATFORMS if label != ARM_LABEL for kind in ("checks", "media")},
                "Unexpected hosted ARM or unrelated artifacts")
        local = verify_local_receipt(receipt, run, jobs["jobs"], commit, version)
    candidates = []
    for label in evidence.PLATFORMS:
        if receipt and label == ARM_LABEL:
            destination = root / label
            download_local_arm(draft_id, commit, version, local, destination, prepare)
            candidates.append(destination)
            continue
        def fetch(kind):
            a = artifact(artifacts["artifacts"], f"next-fx-{kind}-{label}-{commit}", run)
            z = root / f"{kind}-{label}.zip"; download(a, z); return z
        checks = fetch("checks")
        report = read_report(checks); checks.unlink()
        candidate = evidence.validate(report, run, jobs["jobs"], artifacts["artifacts"], commit, version, label)
        if receipt:
            require(report["testRecords"]["tests"] == receipt["testRecords"]["tests"]
                    and report["testSuites"] == receipt["testSuites"],
                    "Local ARM acceptance does not cover the same actual test matrix")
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
        release = exact_draft(draft_id, commit, version)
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
    p.add_argument("--arm-receipt-b64", default="")
    a = p.parse_args()
    require(len(a.arm_receipt_b64) <= 32768, "Oversize local ARM receipt")
    receipt = json.loads(base64.b64decode(a.arm_receipt_b64,validate=True)) if a.arm_receipt_b64 else None
    require(receipt is None or (type(receipt) is dict and bool(receipt) and a.draft_id and a.draft_id>0), "Local ARM requires explicit matching draft")
    with tempfile.TemporaryDirectory() as temp:
        root = pathlib.Path(temp)
        candidates = get_candidates(a.run_id, a.commit, a.version, root, receipt, a.draft_id, a.mode=="prepare")
        body = collector.collect(a.version, a.commit, candidates)
        # Pin is from trusted workflow checkout AND exact candidate commit, never from artifacts.
        remote = api(f"repos/{REPO}/contents/next-fx/src/main/resources/next-fx-update-public-key.txt?ref={a.commit}")
        pin = PIN.read_bytes()
        require(remote.get("encoding") == "base64" and base64.b64decode(remote["content"]).strip() == pin.strip(),
                "Candidate and trusted workflow public pins differ")
        if receipt:
            require(hashlib.sha256(base64.b64decode(pin.strip(), validate=True)).hexdigest() == receipt["publicPinDerSha256"],
                    "Local ARM accepted pin differs from exact candidate public key")
        if a.mode == "prepare":
            require(a.output is not None and (a.draft_id is None or receipt is not None) and a.manifest_b64 is None and a.signature_b64 is None, "Prepare only")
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
