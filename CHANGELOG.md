# Changelog

## 0.2.0

- Added configuration validation with backward-compatible defaults for 0.1 workspaces.
- Added data-driven API contract tests for status, latency, headers, body text, and JSON paths.
- Added multi-page Web smoke tests, ignore patterns, and an optional security-header gate.
- Made the system gate honor enabled/disabled modules and emit machine-readable results.
- Expanded HTTP load tests with request headers and bodies, expected statuses, per-endpoint metrics, minimum RPS thresholds, and explicit remote-target authorization.
- Added CLI integration, configuration, and load-test coverage using the Node.js test runner.
- Improved generated CI, package verification, documentation, and npm exports.

## 0.1.0

- Initial Web, App adapter, HTTP load, CLI, and GitHub Actions quality template.
