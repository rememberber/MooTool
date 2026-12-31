"""Strict stable candidate public-key opt-in; no private key access or publication."""
import base64,hashlib,json,os,re
from pathlib import Path

RESOURCE='next-compose-update-public-key.txt'
PREFIX=bytes.fromhex('302a300506032b6570032100')

def fingerprint(raw):
    if len(raw)>256 or not raw.endswith(b'\n'):raise ValueError('Invalid pinned public key resource')
    try:der=base64.b64decode(raw[:-1],validate=True)
    except ValueError as e:raise ValueError('Invalid public key encoding') from e
    if len(der)!=44 or not der.startswith(PREFIX) or base64.b64encode(der)+b'\n'!=raw:raise ValueError('Noncanonical Ed25519 public SPKI')
    return hashlib.sha256(der).hexdigest()

def source_identity(root):
    root=Path(root);meta=root/'release-candidate.json';public=root/'composeApp/src/desktopMain/resources'/RESOURCE
    if not meta.exists() and not public.exists():return None
    if not meta.is_file() or meta.is_symlink() or not public.is_file() or public.is_symlink():raise ValueError('Incomplete stable candidate trust opt-in')
    version=re.search(r'(?m)^appVersion=(\d+\.\d+\.\d+)$',(root/'gradle.properties').read_text())[1]
    candidate=json.loads(meta.read_text()); expected=fingerprint(public.read_bytes())
    if candidate!={'product':'next-compose','version':version,'keyId':'mootool-next-compose-ota-v1','publicKeySpkiSha256':expected,'mode':'approved-stable-candidate','published':False,'platforms':['linux-x64','macos-arm64','windows-x64']} or int(version.split('.')[0])<1:raise ValueError('Wrong stable candidate source identity')
    return candidate

def verify_jar(z,expected=None):
    if expected is None:expected=os.environ.get('COMPOSE_RELEASE_KEY_FINGERPRINT')
    files=[n for n in z.namelist() if n==RESOURCE]
    if expected is None:
        if files:raise ValueError('Unsigned engineering candidate contains pinned trust key')
        return None
    if not re.fullmatch(r'[0-9a-f]{64}',expected) or files!=[RESOURCE] or z.getinfo(RESOURCE).file_size>256:raise ValueError('Wrong stable candidate embedded key')
    actual=fingerprint(z.read(RESOURCE))
    if actual!=expected:raise ValueError('Stable candidate key fingerprint mismatch')
    return actual

if __name__=='__main__':
    root=Path(__file__).resolve().parents[1]; identity=source_identity(root)
    if identity:
        print('COMPOSE_RELEASE_KEY_FINGERPRINT='+identity['publicKeySpkiSha256'])
        print('ORG_GRADLE_PROJECT_freshReleaseTests=true')
