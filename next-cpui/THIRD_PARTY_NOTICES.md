# Third-party notices

MooTool Next CPUI is independently implemented (MIT). It uses the CPUI 0.4.3 crate and its renderer and icon crates, published by DEEIX-AI under Apache-2.0: https://github.com/DEEIX-AI/cpui. The upstream Apache license and notice are provided in `licenses/`. See the locked Cargo dependencies for other components.

Winc (https://github.com/DEEIX-AI/Winc) is GPL-3.0-or-later. Its settings layout and low-overhead native experience inspired the design; no Winc implementation, icons, fonts, or branding were copied. MooTool uses its own logo and source. This is not Winc or an affiliated release.

P2 structured conversions add quick-xml 0.42.0 (MIT), serde_yaml_ng 0.10.0 (MIT) and its unsafe-libyaml 0.2.11 dependency (MIT). The license texts are included in `licenses/`; input limits, no XML DTD/external entities, and YAML alias/custom-tag refusal are enforced by the application.

P3 adds HTTP, TLS, operating-system credential-store, encoding and cryptographic components; exact locked direct-dependency license files are copied from their published Cargo archives where supplied. Full transitive inventory and distribution audit remain a release gate.

- reqwest 0.12.28: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- tokio 1.55.1: MIT; included upstream files: LICENSE.
- url 2.5.9: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- hmac 0.12.1: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- ring 0.17.14: Apache-2.0 AND ISC; included upstream files: LICENSE,LICENSE-other-bits,LICENSE-BoringSSL.
- toml 0.9.12+spec-1.1.0: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- qrcode 0.14.1: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE.txt,LICENSE-MIT.txt.
- getrandom 0.2.17: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- getrandom 0.4.4: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- zeroize 1.9.2: Apache-2.0 OR MIT; included upstream files: LICENSE-APACHE,LICENSE-MIT.
- keyring 3.6.3: MIT OR Apache-2.0; included upstream files: LICENSE-APACHE,LICENSE-MIT.

- rustls 0.23.49: license files above included, shared HTTP dependency and explicit test-only TLS server.

P4 adds image 0.25.9 (MIT OR Apache-2.0), unicode-normalization 0.1.26 (MIT OR Apache-2.0; bundled Unicode data license also included), quircs 0.10.3 (MIT metadata; exact upstream license included), and lopdf 0.48.0 (MIT). Upstream license files from the pinned Cargo archives are included. QR scanning is local, never opens decoded URLs. PDF parsing uses a strict bounded loader; the PDF worker isolation, full transitive license/security inventory and cross-platform verification remain release gates.

P6 originally added ZIP 4.6.1 (MIT), built with stored/deflated extraction only. Untrusted package bytes are staged privately and constrained before platform seal verification; no extractor is invoked through a shell. Transitive license and advisory review stays a formal release gate.

P7 in progress upgrades ZIP to 9.10.1 (MIT, exact upstream license included) and turns on the updated parser's full local/central-directory header consistency check. See [P7 security review](doc/P7-SECURITY-REVIEW.md) and the locked per-target inventory generator. No stable distribution is claimed until the transitive license/notice and platform gates are complete.
