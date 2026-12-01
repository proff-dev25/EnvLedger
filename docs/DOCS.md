# EnvLedger — the environment-variable contract for your repository

> Every env var your code *reads*, every place it is *declared*, and the drift between them — in one matrix, one severity-scored report, one CI gate, one web UI.

## 1. What is EnvLedger?

EnvLedger is a standalone, open-source **environment-variable contract auditor**. It scans a project for env-var **usage** in code (`process.env.X`, `import.meta.env.X`), parses every **declaration** source (`.env.example`, `.env`, `.env.local`, `.env.production`, `docker-compose.yml`, `Dockerfile`, GitHub Actions workflows), and reconciles the two sides into:

- a **drift matrix** — one row per key: where it is used, where it is declared, a type guess, and a pass/fail status,
- **severity-scored findings** (E001–E006) with stable, diff-friendly ids,
- a **CI audit gate** with baseline files for incremental adoption,
- **zod `env.schema.ts` codegen** for boot-time validation.

It ships as a CLI (`envledger scan | audit | baseline | matrix | codegen`) and a small Express web UI with full CLI ⇄ UI parity. No test framework, no build step, regex-based and deterministic.

## 2. The problem

Environment variables are a distributed, untyped, stringly-typed configuration database with no schema and no compiler. Usage and declaration live in different files, written months apart, and nothing connects them:

| Failure mode | Typical symptom |
| --- | --- |
| Code reads a var nobody declared | Production boots with `undefined` and crashes at 03:00 |
| Declared but never read | Dead config drifts between a dozen environments |
| Secret only in compose/CI, missing from `.env.example` | New dev (or deploy) misses a required credential |
| Real secret committed in `.env.example` | Leaked credential sitting in git history |
| `"3000"` vs `3000` | String arithmetic, NaN at boot, silent misbehaviour |

Code review catches none of this reliably. EnvLedger makes the whole contract visible in one matrix and testable in one gate.

## 3. Features — CLI ⇄ UI

| Feature | CLI | Web UI |
| --- | --- | --- |
| Drift matrix (keys × declaration sources) | `matrix` | Dashboard tab |
| Severity-scored findings | `scan` | Findings tab (+ severity filters) |
| JSON report | `scan --json` / `--out` | `GET /api/report` |
| CI audit gate + baselines | `audit` / `baseline` | — (the gate belongs in CI) |
| zod schema codegen | `codegen` | Codegen tab + copy button |
| Full documentation | — | Docs tab (`GET /api/docs`) |
| Re-scan on demand | re-run the command | Re-scan button (`POST /api/scan`) |
| **Analyze any project (input)** | `scan /path/to/project` | **Analyze any project** card (Dashboard) + `POST /api/scan {"path": …}` |
| Scan history | re-run per target | Recent scans card (`GET /api/history`) |
| Report export | `scan --json --out <file>` | `⬇ JSON` / `⬇ MD` buttons (`GET /api/export`) |
| `.env.example` generator | `dotenv [dir]` | Codegen tab second mode (`GET /api/codegen/dotenv`) |

## 4. Architecture

```
envledger/
├── bin/envledger.mjs          # node launcher (tsx register → CLI)
├── src/
│   ├── cli/index.ts           # Commander CLI: scan / audit / baseline / matrix / codegen
│   ├── server/index.ts        # Express: /api/* + static UI (default port 3101)
│   ├── ui/                    # vanilla SPA: index.html, styles.css, app.js
│   ├── md.ts                  # dependency-free Markdown → HTML (Docs tab)
│   └── engine/
│       ├── walk.ts            # deterministic walker (skips junk dirs, >1MB files)
│       ├── scanners/
│       │   ├── usage.ts       # process.env / import.meta.env in code
│       │   ├── envFiles.ts    # .env.example / .env / .env.local / .env.production
│       │   ├── compose.ts     # docker-compose: environment + env_file
│       │   ├── dockerfile.ts  # Dockerfile ENV / ARG
│       │   └── workflows.ts   # .github/workflows env blocks + secrets refs
│       ├── rules.ts           # E001–E006, secret classification, type guesses
│       ├── codegen.ts         # zod env.schema.ts generator
│       ├── reporter.ts        # version, JSON, ANSI tables
│       └── types.ts           # shared contracts (EnvUsage, EnvDeclaration, Finding…)
├── fixtures/demo-app/         # deliberately broken demo repo (12 findings)
└── docs/DOCS.md               # this file
```

Data flow:

```
 ┌──────────────────── sources ────────────────────┐
 │ code (.ts/.tsx/.js/…)      .env.example / .env* │
 │ docker-compose.yml         Dockerfile           │
 │ .github/workflows/*.yml                         │
 └──────────┬──────────────────────────┬──────────┘
            ▼                          ▼
    scanners/usage         scanners/{envFiles, compose,
    (EnvUsage)                     dockerfile, workflows}
                                   (EnvDeclaration)
            │                          │
            └──────────┬───────────────┘
                       ▼
              rules.ts — E001–E006,
              severity, typeGuess, secret flags
                       ▼
        EnvLedgerReport { meta, keys[], findings[], stats }
                       ▼
        ┌──────────────┴──────────────┐
        ▼                             ▼
  CLI (tables / JSON / gate)    Express server → web UI
```

## 5. Quickstart (30 seconds)

```bash
bun install                                      # or npm install
bun run cli -- scan fixtures/demo-app            # human-readable report
bun run cli -- scan fixtures/demo-app --json     # machine-readable report
bun run demo                                     # shorthand for the scan above
PORT=3101 bun src/server/index.ts                # web UI on http://localhost:3101
```

The bundled fixture is deliberately broken: 12 findings — 4 critical, 3 high, 0 medium, 2 low, 3 info.

## 6. CLI reference

| Command | Flags | What it does | Exit codes |
| --- | --- | --- | --- |
| `envledger scan [dir]` | `--json`, `--out <file>` | Print summary + findings + drift matrix (optionally JSON / write JSON) | 0, 2 |
| `envledger audit [dir]` | `--max-severity <level>` (default `high`), `--baseline <file>` | Exit 1 if any finding at severity ≥ max survives the baseline | 0, 1, 2 |
| `envledger baseline [dir]` | `--out <file>` (default `.envledger-baseline.json`) | Write current finding ids as `{"ids":[…]}` | 0, 2 |
| `envledger matrix [dir]` | — | ASCII `✓`/`·` drift matrix | 0, 2 |
| `envledger codegen [dir]` | `--out <file>` | Generate zod `env.schema.ts` (stdout or file) | 0, 2 |
| `envledger dotenv [dir]` | `--out <file>` | Generate a ready-to-commit `.env.example` from scanned usage (stdout or file) | 0, 2 |

Exit codes: **0** clean / within gate · **1** audit gate failed · **2** usage error (bad dir, bad baseline, unknown flag).

A baseline is plain JSON — `{"ids": ["E001:KEY:src/app.ts:5", …]}`. Commit one and the gate only fails on *new* drift. Ids are `CODE:KEY:file:line`, so they are stable for a given key at a given location; moving code changes the id, which deliberately re-flags it during refactors.

Paths: all tool-owned paths resolve via `import.meta.url` (never `process.cwd()`); relative arguments resolve against the EnvLedger package directory, absolute paths audit external repositories.

## 7. HTTP API (default port 3101)

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/health` | `{ok: true, name: "envledger", version, uptimeSec, scannedAt}` |
| GET | `/api/report` | Full `EnvLedgerReport` JSON (boot scan of `fixtures/demo-app`) |
| POST | `/api/scan` | Re-scan and return the fresh report — `{"path": "/any/project"}` audits any folder (omitting `path` rescans the demo fixture) |
| POST | `/api/scan/reset` | Restore the bundled demo fixture as the scan target |
| GET | `/api/codegen` | `{file: "env.schema.ts", content}` |
| GET | `/api/codegen/dotenv` | `{file: ".env.example", content}` — generated dotenv template |
| GET | `/api/history` | Last 8 scans, newest first (`{entries: [{id, at, target, summary, report}]}`) |
| GET | `/api/export?format=json\|md` | Download the current report as an attachment |
| GET | `/api/docs` | `{markdown, html}` — this document rendered |
| GET | `/` | The web UI (`__XT_PORT__` template placeholders replaced with the real port) |
| * | unknown `/api/*` | JSON 404 |

HTML and API responses carry `Cache-Control: no-store`. The port comes from `process.env.PORT` and defaults to 3101.

## 8. Web UI guide

Four tabs, vanilla JS, no build step, no CDN:

- **Dashboard** — four stat cards (Total / Critical / High / Info & low), a Re-scan button, and the full drift matrix: `✓` (accent) means present, `·` (muted) means absent; the status chip shows the worst finding severity per key, and clean rows show a green `✓ pass`.
- **Findings** — severity filter chips (All / Critical / High / Medium / Low / Info) and one card per finding: severity-colored code chip, title, message, mono `file:line`, and a `→ Fix:` action line. An empty state appears when a filter matches nothing.
- **Codegen** — the generated zod schema in a scrollable `<pre>` with a copy button (Clipboard API with a `textarea` fallback).
- **Docs** — `docs/DOCS.md`, rendered server-side by the dependency-free Markdown renderer.

Tab data is lazy-loaded on first open and cached in memory; skeletons show while loading; if the API is unreachable you get `⚠ API unreachable — is the EnvLedger server running?`. The layout is responsive: stat cards go 4 → 2 columns under 900px and 1 column under 560px.

## 9. CLI ⇄ UI parity

| Data | CLI surface | UI surface | Same source |
| --- | --- | --- | --- |
| Full report | `scan` output | Dashboard + Findings | `scan()` |
| Drift matrix | `matrix` | Dashboard table | `keys[]` |
| Findings | findings table | Finding cards | `findings[]` |
| Codegen | `codegen` | Codegen tab | `generateEnvSchema()` |
| Docs | `docs/DOCS.md` | Docs tab | same file via `/api/docs` |

## 10. How it helps engineers — three concrete scenarios

### Scenario A — onboarding a new developer

A new teammate clones the repo, copies `.env.example` to `.env`, and runs the app. It dies: `JWT_SECRET` is missing — it only existed in a colleague's `.env.local` and in the deploy pipeline. `envledger scan` surfaces **E003 (high): Required secret missing from .env.example: JWT_SECRET**. Ten seconds to fix, one fewer Slack thread. E001 (used-but-undeclared, critical) guarantees the reverse case too: no code path reads a variable that no environment provides.

### Scenario B — pre-deploy CI gate

Add one step to CI:

```yaml
- run: bun run cli -- audit . --max-severity high
```

The first run fails with 7 findings, so you generate a baseline once:

```bash
bun run cli -- baseline . --out .envledger-baseline.json
bun run cli -- audit . --baseline .envledger-baseline.json   # exit 0
```

Commit the baseline. From then on the gate is silent about known debt and turns red **only for new drift** — a variable used but never declared, or a fresh secret that never made it into `.env.example`. That is exactly the diff you want a reviewer to look at.

### Scenario C — secret-rotation audit

After an incident you must answer: *which secrets exist, where are they referenced, and did any real value get committed?* EnvLedger secret-classifies keys by name (`SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|AWS_|CREDENTIAL|SIGNING`) and by value prefix (`sk_live_`, `sk_test_`, `ghp_`, `AKIA`, `xox`). **E004 (critical)** fires when a secret-classified key sits in `.env.example` with a non-placeholder value — the bundled fixture ships one (`STRIPE_API_KEY=planted-demo-secret-for-E004`, deliberately not a provider key shape so git hosts do not treat it as a real Stripe secret). The matrix then shows every CI `secrets.*` reference, so a rotation checklist can be generated mechanically instead of by grep archaeology.

## 11. What it scans

| Source | Files | Extracts |
| --- | --- | --- |
| Code usage | `.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` (≤1MB) | `process.env.X`, `process.env["X"]`, `import.meta.env.X`, and `Number/parseInt/parseFloat(process.env.X)` casts |
| Example / dotenv | `.env.example`, `.env`, `.env.local`, `.env.production` | `KEY=VALUE` lines (comments, `export ` prefixes, quotes handled) |
| Compose | `docker-compose*.yml`, `compose*.yml` | `services.*.environment` (list and map form), `services.*.env_file` references |
| Docker | `Dockerfile`, `Dockerfile.*` | `ENV` / `ARG` directives |
| CI | `.github/workflows/*.yml|yaml` | every `env:` block at any depth + `${{ secrets.X }}` / `${{ vars.X }}` references |

The walker skips `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `coverage/` and any file larger than 1MB, and sorts deterministically so repeated scans produce identical output.

## 12. Findings reference

| Code | Severity | Meaning |
| --- | --- | --- |
| E001 | critical | Used in code but declared nowhere — boots as `undefined` |
| E002 | low | Declared but never read — dead config (`NODE_ENV` and `npm_*` excluded; `PORT` is a normal variable) |
| E003 | high | Declared in compose / Dockerfile / CI but missing from `.env.example` (secret-classified or CI-declared keys) |
| E004 | critical | Secret-classified key in `.env.example` with a non-placeholder value (placeholders are empty, `<…>`, or whole-value `changeme` / `xxx` / `example` / `your-*` — substring matches do not count) |
| E005 | info | Type guess — value parses as number / boolean / http(s) URL, or the key is read via `Number(process.env.X)`; one finding per key |
| E006 | medium | Exists only in `.env.example` and is unused — stale example entry |

## 13. Limitations & roadmap

**Known limitations**

- The usage scan is **regex-based**, not AST: computed keys (`process.env[prefix + name]` with a non-literal expression), destructured reads (`const { PORT } = process.env`), and runtime injection via `dotenv.config()` are not tracked. Bracket access with a string literal *is* tracked.
- Type guesses are heuristic: `postgres://` and `redis://` connection strings are intentionally *not* classified as `url` — only `http(s)://` — because connection strings carry their own semantics.
- Declaration parsing is best-effort YAML/regex; exotic compose anchors and aliases may be missed.
- Keys are tracked globally; the `service` field is reserved for future per-service reporting.

**Roadmap**

- Monorepo support: per-service matrices and per-service gates.
- VS Code extension: inline warnings on `process.env.X` reads.
- Declaration adapters for dotenv-vault, AWS SSM, Secret Manager.
- JSON Schema and compose `env_file` codegen output.

## 14. FAQ

**Why regex instead of an AST?** Zero dependencies, millisecond scans on large repos, deterministic ids. The documented dynamic-access misses are the trade-off; an AST pass is on the roadmap.

**Why does E003 only fire for some compose keys?** Non-secret, non-CI compose keys (e.g. `REDIS_URL`) are deployment wiring rather than developer-facing contract; their failure modes are covered by E001/E002. Secret-classified and CI-declared keys *must* appear in `.env.example`, because anyone booting from the example file will miss them.

**Does the web server only audit the fixture?** No. It boots on the bundled `fixtures/demo-app` so the demo is self-contained, but the Dashboard's **Analyze any project** card (or `POST /api/scan {"path": …}`) points it at any folder on this machine — the same deterministic engine the CLI runs. `POST /api/scan/reset` returns to the demo fixture at any time.

**Does it leak secret values?** No. Values are read only to classify keys and detect placeholders; findings reference `file:line`, never print values.

**Windows?** Yes. All report paths are posix-normalized for stability across platforms.

## 15. Contributing

```bash
npm install
npx tsc --noEmit                 # typecheck must stay clean
npm run demo                     # golden gate — exit 1 on mismatch
```

`fixtures/demo-app` is the golden test: it must always produce exactly **12 findings — 4 critical / 3 high / 0 medium / 2 low / 3 info** (E001×3, E002×2, E003×3, E004×1, E005×3). The fixture ships `.env.example` with a planted non-placeholder secret value for E004 (`planted-demo-secret-for-E004`). E006 is implemented but not planted (medium stays 0). If you change the engine, update the fixture and `GOLDEN` in `src/cli/index.ts` together.

## 16. License

MIT © Anik Paul — see `LICENSE`.

## Analyze any project from the UI

The Dashboard has an **Analyze any project** card. Type any project folder path on this machine
(absolute, or relative to the EnvLedger root) and press **Analyze** — the same deterministic engine
the CLI runs will audit that project's env-var contract and render its drift matrix, findings and
codegen. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan` with `{"path": "/path/to/project"}` (400 with an actionable message when the path is missing/not a directory); `POST /api/scan/reset` returns to the demo fixture.
- CLI parity: `envledger scan /path/to/project` does exactly the same scan.

## Pro features

### Scan history

Every scan — boot, demo restore or "analyze any project" — is recorded in an in-memory
ring buffer (last 8). The Dashboard's **Recent scans** card lists them (target, time,
finding summary); clicking an entry reopens that full report instantly.

- API: `GET /api/history` → `{ entries: [{ id, at, target, summary, report }] }` (newest first).

### Report export

Download the current report as a standalone file from the Dashboard toolbar.

- `⬇ JSON` → `envledger-report.json` — the full machine-readable report.
- `⬇ MD` → `envledger-report.md` — a GitHub-ready Markdown document (summary table,
  findings table, drift matrix).
- API: `GET /api/export?format=json` or `GET /api/export?format=md`
  (served with `Content-Disposition: attachment`).

### `.env.example` generator

The Codegen tab now has two modes:

- **env.schema.ts** — the original zod schema + `parseEnv()` helper.
- **.env.example** — a ready-to-commit env template generated from the scanned usage:
  one line per used key (sorted), each with a comment listing where it was declared,
  its type guess, and an explicit warning on secret keys.

- API: `GET /api/codegen/dotenv` → `{ file: ".env.example", content }`.
- CLI parity: `envledger dotenv [dir] --out .env.example` (prints to stdout without `--out`).

### CLI additions

```bash
envledger dotenv .                      # print .env.example to stdout
envledger dotenv . --out .env.example   # write it next to your code
```
