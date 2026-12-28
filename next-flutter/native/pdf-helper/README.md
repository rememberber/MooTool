# MooTool Flutter local PDF helper

The conservative PDF compression and page-copy engine is adapted from the same
MooTool repository's CPUI source-stage commit 8152777f (MIT), without CPUI/UI or
web runtime dependencies. A Flutter-owned bridge reads only explicitly selected
regular local files (50 MiB combined / 500 pages), then sends immutable bytes
to the independently bounded parser child via anonymous file handles. No cloud
service, no shell, no source modification. The bridge only exports a prepared
PDF to a new selected filename, atomically without overwrite. The parent
monitors/reaps the parser; stdin EOF cancels an interrupted bridge.

The shared image and lopdf licenses are included. Full transitive dependency
audit/SBOM and platform package acceptance remain release gates.

P3 extends the same independently packaged companion for bounded local media
file reads, atomic new image export and isolated QR recognition (quircs 0.10.3;
no URL opening). The name remains compatible with the original PDF companion.
Actual selected bytes reach the QR child through anonymous descriptors.
