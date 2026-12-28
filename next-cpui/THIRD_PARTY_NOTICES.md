# Third-party notices

MooTool Next CPUI is independently implemented (MIT). It uses the CPUI 0.4.3 crate and its renderer and icon crates, published by DEEIX-AI under Apache-2.0: https://github.com/DEEIX-AI/cpui. The upstream Apache license and notice are provided in `licenses/`. See the locked Cargo dependencies for other components.

Winc (https://github.com/DEEIX-AI/Winc) is GPL-3.0-or-later. Its settings layout and low-overhead native experience inspired the design; no Winc implementation, icons, fonts, or branding were copied. MooTool uses its own logo and source. This is not Winc or an affiliated release.

P2 structured conversions add quick-xml 0.42.0 (MIT), serde_yaml_ng 0.10.0 (MIT) and its unsafe-libyaml 0.2.11 dependency (MIT). The license texts are included in `licenses/`; input limits, no XML DTD/external entities, and YAML alias/custom-tag refusal are enforced by the application.
