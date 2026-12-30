# MooTool Next FX independent release trust

- Product `next-fx`, tag channel `next-fx-v*`, key ID `mootool-next-fx-ota-v1`, separate Ed25519 trust from Classic, Electron, Tauri, Native, CPUI, Flutter, Compose, and other projects.
- Only the X.509 public key is embedded in the application. The private PKCS#8 file is held in the owner's private local signing directory, outside Git, with owner-only directory and file access. No private-key bytes in repository, CI artifacts, environment variables, or logs.
- 1.0.0 is formally released at the exact accepted candidate tag `next-fx-v1.0.0`. Future candidates are not releases before explicit promotion. Exact commit and runtime inventory, real native package/rollback tests, and compact CI artifact identity/digest and dual-hash evidence must pass first. A hosted ARM capacity cancellation can use Bob's exact clean local trusted ARM acceptance only after other supported platforms pass.
- Normal promotion takes the same exact tested candidates and verifies all bytes, identity and hashes inside the trusted CI promotion stage, with the independent update signature verified against the embedded key. The owner-local signing step can consume the small canonical verified manifest, not download all packages. Release stage must reverify payloads against that signed manifest; protected release and explicit publish approval remain distinct. No rebuild just to publish, no moving existing tags, and no unsigned public release.

Public trust fingerprint (SHA-256 of DER public key):
`beb2f3874301b8c3f850e2109bf3064e84668aeaca0e304236adc303276e3be3`.

Local independent key-generation/sign/verify challenge succeeded with owner-only permissions. Pinned-key and temporary-fixture trust tests run without accessing the production private key.
