"""Single-use, fail-closed recovery for MooTool Next Electron 1.6.1.

Only the exact owner-approved ARM candidate and exact previously successful CI
archives are accepted. No credentials, private keys, or CI secrets are handled
by this script; signing stays in the existing dedicated signing step.
"""
import hashlib
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import zipfile

REPO = "rememberber/MooTool"
TAG = "next-electron-v1.6.1"
SHA = "21e51eabef43d70bb62c359fd418bc5bf0a2893e"
RUN = 52551435631
ARM = {
    "MooTool-Next-Electron-1.6.1-mac-arm64.dmg",
    "MooTool-Next-Electron-1.6.1-mac-arm64.dmg.blockmap",
    "MooTool-Next-Electron-1.6.1-mac-arm64.zip",
}
P = "MooTool-Next-Electron-1.6.1-"
CI = {
    18156954081: ("mac-intel", 278358809, "sha256:2ec7dbfc25f7e6ab1d674db4e0022afb376d7602b27462488a351a484cc277f9",
                  {P+"mac-x64.dmg", P+"mac-x64.dmg.blockmap", P+"mac-x64.zip"}),
    18158962984: ("windows-x64", 277949812, "sha256:8c5999943c975b9b86d93614358eea33d90aae9b870f395d1430fd75a3ad1c94",
                  {P+"win-x64-portable.exe", P+"win-x64-setup.exe", P+"win-x64-setup.exe.blockmap", "x64.yml", "win32-x64.json", "MooTool-OCR-a33a4af4f2c97ea84c7f17bf270ef9bd295b6d8cd9073820bdb5ae32da3fd2d9-win32-x64.bin.gz"}),
    18157703516: ("linux-x64", 299844689, "sha256:a2122a96763c7b460438c737dfaf2b94f5c4688432f53a86c82a79f09c00d9ea",
                  {P+"linux-x64.AppImage", P+"linux-x64.deb", "x64-linux.yml", "linux-x64.json", "MooTool-OCR-49376ec912edaefa3d866614b6999e7160415d5a45d3c988b473021815f5fc84-linux-x64.bin.gz"}),
}
UNSIGNED = ARM.union(*(item[3] for item in CI.values()))
SIGNED = UNSIGNED | {"next-electron-update.json", "next-electron-update.sig"}

def require(condition, message):
    if not condition: raise ValueError(message)

def gh_json(path):
    return json.loads(subprocess.check_output(["gh", "api", "repos/"+REPO+"/"+path]))

def digest(path):
    with path.open("rb") as stream:
        return "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()

def files(directory):
    result = {item.name for item in directory.iterdir()}
    require(all(p.is_file() and not p.is_symlink() for p in directory.iterdir()), "non-regular asset")
    return result

def assert_tag():
    remote = subprocess.check_output(["git", "ls-remote", "origin", "refs/tags/"+TAG, "refs/tags/"+TAG+"^{}"], text=True)
    refs = dict((name, value) for value, name in (line.split() for line in remote.splitlines()))
    require(refs.get("refs/tags/"+TAG) == "91c86b7248171ef58cfef2ef278c45dfed061404" and refs.get("refs/tags/"+TAG+"^{}") == SHA, "release tag moved")

def release(draft_id, must_be_draft=True):
    require(draft_id == 503190563, "wrong approved draft")
    result = gh_json(f"releases/{draft_id}")
    require(result["id"] == draft_id and result["tag_name"] == TAG and not result["prerelease"]
            and result["draft"] == must_be_draft, "wrong release identity or state")
    return result

def download(path, destination, *, binary=False):
    with destination.open("xb") as handle:
        args = ["gh", "api"]
        if binary: args += ["-H", "Accept: application/octet-stream"]
        subprocess.run(args + ["repos/"+REPO+"/"+path], stdout=handle, check=True)

def unpack(archive, directory, expected):
    with zipfile.ZipFile(archive) as zip_file:
        members = zip_file.infolist()
        require(len(members) == len(expected) and {m.filename for m in members} == expected, "archive names mismatch")
        for member in members:
            kind = stat.S_IFMT(member.external_attr >> 16)
            require(not member.is_dir() and kind in (0, stat.S_IFREG) and 0 < member.file_size < 2 * 1024**3, "invalid asset entry")
            destination = directory / member.filename
            with zip_file.open(member) as source, destination.open("xb") as output:
                import shutil
                shutil.copyfileobj(source, output, length=1024*1024)
            require(destination.stat().st_size == member.file_size, "incorrect extracted size")

def prepare(directory, spec):
    assert_tag()
    directory.mkdir(exist_ok=False)
    draft = release(spec["draft_id"])
    assets = {a["name"]: a for a in draft["assets"]}
    require(len(assets) == len(draft["assets"]) and ARM <= set(assets) <= SIGNED, "unexpected draft content")
    require(set(spec["arm"]) == ARM, "bad ARM pin list")
    for name in sorted(ARM):
        expected = spec["arm"][name]
        asset = assets[name]
        require(asset["state"] == "uploaded" and asset["id"] == expected["id"] and asset["size"] == expected["size"] and asset["digest"] == expected["digest"], "ARM draft pin mismatch")
        path = directory/name
        download(f"releases/assets/{asset['id']}", path, binary=True)
        require(path.stat().st_size == expected["size"] and digest(path) == expected["digest"], "ARM downloaded bytes mismatch")
    run = gh_json(f"actions/runs/{RUN}")
    require(run["head_sha"] == SHA and run["head_branch"] == TAG and run["event"] == "push" and run["status"] == "completed", "wrong source CI run")
    jobs = gh_json(f"actions/runs/{RUN}/attempts/2/jobs?per_page=100")["jobs"]
    by_name = {j["name"]: j for j in jobs}
    for name, job_id in {"Validate Electron release metadata":162610928298,"macOS Intel":162610838296,"Windows x64":162610835750,"Linux x64":162610840213}.items():
        require(by_name[name]["id"] == job_id and by_name[name]["conclusion"] == "success", "required CI job failed: " + name)
    armjob = by_name["macOS Apple Silicon"]
    require(armjob["id"] == 162610836529 and armjob["conclusion"] == "cancelled" and armjob.get("runner_id") in (0, None) and not armjob["steps"], "ARM job wasn't a runner allocation cancellation")
    for artifact_id, (target, size, checksum, expected) in CI.items():
        meta = gh_json(f"actions/artifacts/{artifact_id}")
        require(meta["id"] == artifact_id and meta["name"] == "mootool-next-electron-"+target and
                not meta["expired"] and meta["size_in_bytes"] == size and meta["digest"] == checksum and
                meta["workflow_run"]["id"] == RUN and meta["workflow_run"]["head_sha"] == SHA, "CI pin mismatch")
        archive = directory.parent/f"ci-{artifact_id}.zip"
        download(f"actions/artifacts/{artifact_id}/zip", archive)
        require(archive.stat().st_size == size and digest(archive) == checksum, "CI archive digest mismatch")
        unpack(archive, directory, expected)
        archive.unlink()
    require(files(directory) == UNSIGNED and len(UNSIGNED) == 17, "incomplete unsigned 17-asset set")
    print("Verified exact owner-approved ARM and 3 pinned CI archives; 17 unsigned assets.")

def publish(directory, spec):
    assert_tag()
    draft = release(spec["draft_id"])
    previous = {a["name"]: a for a in draft["assets"]}
    require(len(previous) == len(draft["assets"]) and ARM <= set(previous) <= SIGNED, "draft changed")
    require(files(directory) == SIGNED and len(SIGNED) == 19, "incorrect signed set")
    for name in ARM:
        require(previous[name]["id"] == spec["arm"][name]["id"] and digest(directory/name) == spec["arm"][name]["digest"], "ARM asset changed")
    # A partially uploaded draft is safe to resume: existing files must be
    # exact verified bytes, never clobbered; new files are addressed to the
    # immutable draft ID, not the mutable/ambiguous release name.
    for name, asset in previous.items():
        local = directory/name
        require(asset["state"] == "uploaded" and asset["size"] == local.stat().st_size and asset["digest"] == digest(local), "existing draft asset differs: "+name)
    def upload(name):
        local = directory/name
        result = json.loads(subprocess.check_output([
            "gh", "api", "--method", "POST", "-H", "Content-Type: application/octet-stream",
            f"https://uploads.github.com/repos/{REPO}/releases/{spec['draft_id']}/assets?name={name}",
            "--input", str(local),
        ]))
        require(result["name"] == name and result["state"] == "uploaded" and result["size"] == local.stat().st_size and result["digest"] == digest(local), "uploaded asset differs: "+name)
        print("Draft asset verified: "+name, flush=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(upload, sorted(SIGNED-set(previous))))
    current = release(spec["draft_id"])
    assets = {a["name"]: a for a in current["assets"]}
    require(set(assets) == SIGNED and len(current["assets"]) == 19, "draft upload incomplete")
    for name, asset in assets.items():
        path = directory/name
        require(asset["state"] == "uploaded" and asset["size"] == path.stat().st_size and asset["digest"] == digest(path), "uploaded draft asset mismatch: "+name)
    assert_tag()
    subprocess.run(["gh", "api", "--method", "PATCH", f"repos/{REPO}/releases/{spec['draft_id']}",
                    "-F", "draft=false", "-F", "prerelease=false", "-f", "make_latest=false"], check=True, stdout=subprocess.DEVNULL)
    public = release(spec["draft_id"], False)
    require(public.get("published_at") and {a["name"]:a["digest"] for a in public["assets"]} == {a["name"]:a["digest"] for a in current["assets"]}, "published release mismatch")
    print("Published exactly 19 verified assets; no release tag changed.")

if __name__ == "__main__":
    command, directory, spec_file = sys.argv[1:]
    require(os.environ.get("GITHUB_REPOSITORY") == REPO and os.environ.get("GITHUB_REF") == "refs/heads/master", "recovery is restricted to official master")
    spec = json.loads(Path(spec_file).read_text())
    if command == "prepare": prepare(Path(directory), spec)
    elif command == "publish": publish(Path(directory), spec)
    else: raise ValueError("Unknown command")
