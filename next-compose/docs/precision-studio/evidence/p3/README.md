# P3 development candidate acceptance · 2026-12-30

The 20 screenshots show the real production Compose screens with synthetic values evaluated by their actual engines. The matrix asserts ten tool titles and their input semantics at 560, 960 and 1440 pixels, Chinese/English/Japanese, light and dark (180 layouts). The screenshots show representative Chinese result layouts; they do not claim physical mouse/IME/clipboard action. Each tool also has actual focused workflow tests, including source/preview boundaries, cancellation or stale-result invalidation where applicable, exact values and new error cases.

| Tool | Dark 960 | Light 560 |
|---|---|---|
| diff | [Screenshot](dark-960-diff.png) | [Screenshot](light-560-diff.png) |
| reformat | [Screenshot](dark-960-reformat.png) | [Screenshot](light-560-reformat.png) |
| config | [Screenshot](dark-960-config.png) | [Screenshot](light-560-config.png) |
| protobuf | [Screenshot](dark-960-protobuf.png) | [Screenshot](light-560-protobuf.png) |
| ua | [Screenshot](dark-960-ua.png) | [Screenshot](light-560-ua.png) |
| encode | [Screenshot](dark-960-encode.png) | [Screenshot](light-560-encode.png) |
| regex | [Screenshot](dark-960-regex.png) | [Screenshot](light-560-regex.png) |
| cron | [Screenshot](dark-960-cron.png) | [Screenshot](light-560-cron.png) |
| time | [Screenshot](dark-960-time.png) | [Screenshot](light-560-time.png) |
| calculator | [Screenshot](dark-960-calculator.png) | [Screenshot](light-560-calculator.png) |

Local full regression: 442 suites, 1,401 tests, zero failures/errors, three conditional skips (two network smoke tests and existing request-body real focus assumption). Native product 0.5.0/native package 1.5.0. Exact audited runtime inventory matches all 154 components and 105 artifact hashes. No release or hosted platform pass claimed until exact CI completes.

Actual packaged ARM formatter, Protobuf and calculator launched as separate owned processes with synthetic profiles, correct route, owned native window, exact version marker and SQLite integrity. Window-only screenshot capture was unavailable, so the images above are the actual production Compose matrix renderings, not packaged native-window screenshots.
