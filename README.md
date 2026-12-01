# EnvLedger

![license](https://img.shields.io/badge/license-MIT-10b981)
![status](https://img.shields.io/badge/status-beta-orange)
![node](https://img.shields.io/badge/node-%3E%3D20-blue)
![bun](https://img.shields.io/badge/bun-tested-f472b6)
![golden](https://img.shields.io/badge/golden-12%20findings-10b981)

**The environment-variable contract for your entire repository.**

EnvLedger scans a project for env-var **usage** (`process.env.X`, `import.meta.env.X`), parses every **declaration** source (`.env.example`, `.env*`, `docker-compose.yml`, `Dockerfile`, GitHub Actions workflows), and reconciles the two sides into a drift matrix, severity-scored findings, a CI audit gate with baselines, and zod `env.schema.ts` codegen — from one CLI and one web UI with full parity.

## Why

Usage and declaration live in different files, written months apart:

- code reads a var nobody declared → production boots with `undefined`
- a secret exists only in compose/CI → new devs miss a required credential
- a non-placeholder secret sits in `.env.example` → leaked credential in git
- `"3000"` vs `3000` → string arithmetic and NaN at boot

EnvLedger makes the whole contract visible and testable.

## 30-second quickstart

```bash
bun install
npm run demo                                   # golden gate: 12 findings (4c/3h/0m/2l/3i) — exit 1 on mismatch
npm run cli -- scan fixtures/demo-app --json   # same fixture, JSON report
bun run cli -- matrix fixtures/demo-app         # ASCII ✓/· drift matrix
bun run cli -- audit fixtures/demo-app          # exit 1 — gate works
bun run cli -- baseline fixtures/demo-app --out /tmp/el.json
bun run cli -- audit fixtures/demo-app --baseline /tmp/el.json   # exit 0 — within baseline
PORT=3101 bun src/server/index.ts               # web UI → http://localhost:3101
```

## What you get

- **Drift matrix** — one row per key: used? in `.env.example`? dotenv? compose? Dockerfile? CI? type guess? secret?
- **Findings E001–E006** — stable ids (`E001:KEY:file:line`), severity-scored (critical → info)
- **CI audit gate** — `audit` exits 1 on any finding ≥ `--max-severity` that isn't excluded by a committed baseline
- **zod codegen** — sorted used keys, E005 type guesses, JSDoc provenance, `parseEnv()` that lists ALL missing keys
- **Web UI** — Dashboard (stats + matrix), Findings (severity filters), Codegen (copy button), Docs — no build step, no CDNs

## CLI

| Command | Flags | Exit codes |
| --- | --- | --- |
| `scan [dir]` | `--json`, `--out <file>` | 0 / 2 |
| `audit [dir]` | `--max-severity <level>` (default high), `--baseline <file>` | 0 / 1 / 2 |
| `baseline [dir]` | `--out <file>` (default `.envledger-baseline.json`) | 0 / 2 |
| `matrix [dir]` | — | 0 / 2 |
| `codegen [dir]` | `--out <file>` | 0 / 2 |
| `dotenv [dir]` | `--out <file>` | 0 / 2 |

## Analyze any project

The web UI's Dashboard has an **Analyze any project** card: type any project folder path on this machine and press **Analyze** — the same deterministic engine the CLI runs audits that project's env contract and re-renders the drift matrix, findings and codegen. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan {"path": "/path/to/project"}` · `POST /api/scan/reset`
- CLI parity: `envledger scan /path/to/project` runs the identical scan

## Pro features

- **Scan history** — the last 8 scans (boot, demo, custom targets) with one-click reopen (`GET /api/history`)
- **Report export** — `⬇ JSON` / `⬇ MD` GitHub-ready downloads from the Dashboard (`GET /api/export?format=json|md`)
- **`.env.example` generator** — Codegen tab's second mode, or `envledger dotenv [dir] --out .env.example`

## Learn more

- Full documentation: [`docs/DOCS.md`](docs/DOCS.md) (also served in the UI's Docs tab via `/api/docs`)
- Architecture, the three engineer scenarios (onboarding, CI gate, secret rotation), HTTP API tables and limitations live there.

## Findings reference

| Code | Severity | Meaning |
| --- | --- | --- |
| E001 | critical | Used in code but declared nowhere — boots as `undefined` |
| E002 | low | Declared but never read — dead config (`NODE_ENV`/`npm_*` excluded) |
| E003 | high | Declared in compose / Dockerfile / CI but missing from `.env.example` |
| E004 | critical | Real-looking secret committed in `.env.example` |
| E005 | info | Type guess (number / boolean / url / `Number(...)` cast) |
| E006 | medium | Example-only and unused — stale entry |

## Design notes

- **Deterministic** — same input directory ⇒ identical keys, findings, ids and ordering (sorted everywhere).
- **No build step** — TypeScript runs via tsx; the UI is vanilla HTML/CSS/JS; docs render with a tiny dependency-free Markdown engine.
- **cwd-independent** — every tool-owned path anchors to `import.meta.url`; the CLI behaves identically from any working directory.
- **Safe by default** — secret values are never printed; findings reference `file:line` only.

## License

MIT © Anik Paul — see [LICENSE](LICENSE).
