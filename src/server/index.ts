import express from "express";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { scan } from "../engine/index";
import { generateEnvSchema, generateDotenvExample } from "../engine/codegen";
import { getVersion, reportToMarkdown } from "../engine/reporter";
import { renderMarkdown } from "../md";
import type { EnvLedgerReport } from "../engine/types";

// ── PATH RULE ────────────────────────────────────────────────────────────────
// Every filesystem path anchors to this module's URL — NEVER process.cwd() —
// so the server runs from any cwd.
const HERE = fileURLToPath(new URL(".", import.meta.url)); // .../envledger/src/server/
const ROOT = resolve(HERE, "..", ".."); // .../envledger/
const FIXTURE_DIR = join(ROOT, "fixtures", "demo-app");
const UI_DIR = join(ROOT, "src", "ui");
const DOCS_MD = join(ROOT, "docs", "DOCS.md");

const PORT = Number(process.env.PORT) || 3101;
const BOOT_MS = Date.now();

let lastReport: EnvLedgerReport | null = null;
let scannedAt: string | null = null;
/** Current scan target — "demo" until the user points the UI at another project. */
let lastScanDir: string | null = null; // null = bundled demo fixture

// ── SCAN HISTORY (in-memory ring buffer, newest first) ──────────────────────
// Pro feature: every scan (boot, demo restore or "analyze any project") is
// recorded so the UI can list and revisit recent reports.
interface HistoryEntry {
  id: number;
  at: string;
  target: string;
  summary: string;
  report: EnvLedgerReport;
}
const HISTORY_LIMIT = 8;
const history: HistoryEntry[] = [];
let historySeq = 0;

function recordHistory(report: EnvLedgerReport): void {
  history.unshift({
    id: ++historySeq,
    at: report.meta.generatedAt,
    target: report.meta.dir,
    summary: `${report.stats.total} finding(s) · ${report.keys.length} keys · ${report.meta.filesScanned} files`,
    report,
  });
  if (history.length > HISTORY_LIMIT) history.pop();
}

function runScan(): EnvLedgerReport {
  const report = scan(lastScanDir ?? FIXTURE_DIR);
  lastReport = report;
  scannedAt = report.meta.generatedAt;
  recordHistory(report);
  return report;
}

/**
 * Resolve a user-supplied scan target (UI "analyze any project" input).
 * Accepts absolute paths and paths relative to the EnvLedger package root.
 * Throws with an actionable message when the target is not a directory.
 */
function resolveScanTarget(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("missing \"path\" in request body — e.g. { \"path\": \"/home/z/my-project/devtools/pageproof\" }");
  }
  const raw = input.trim();
  const abs = resolve(raw.startsWith("/") ? raw : join(ROOT, raw));
  if (!existsSync(abs)) throw new Error(`scan target does not exist: ${abs}`);
  if (!statSync(abs).isDirectory()) throw new Error(`scan target is not a directory: ${abs}`);
  return abs;
}

// Boot scan — never crash the server on failure.
try {
  runScan();
} catch (err) {
  console.error("[envledger] boot scan failed:", err);
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
app.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const h =
  (fn: express.RequestHandler): express.RequestHandler =>
  (req, res, next) => {
    // Promise.resolve().then(...) also catches synchronous throws from fn.
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (!res.headersSent) res.status(500).json({ error: message });
        else next(err);
      });
  };

app.get(
  "/api/health",
  h((_req, res) => {
    res.json({
      ok: true,
      name: "envledger",
      version: getVersion(),
      uptimeSec: Math.round((Date.now() - BOOT_MS) / 1000),
      scannedAt,
    });
  }),
);

app.get(
  "/api/report",
  h((_req, res) => {
    if (!lastReport) {
      res.status(500).json({ error: "no report available — boot scan failed; POST /api/scan to retry" });
      return;
    }
    res.json(lastReport);
  }),
);

app.post(
  "/api/scan",
  h((req, res) => {
    const body = (req.body ?? {}) as { path?: unknown };
    if (body.path !== undefined) {
      // User pointed the UI at a project — validate, then adopt it as the new target.
      try {
        lastScanDir = resolveScanTarget(body.path);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
    res.json(runScan());
  }),
);

app.post(
  "/api/scan/reset",
  h((_req, res) => {
    lastScanDir = null; // back to the bundled demo fixture
    res.json(runScan());
  }),
);

app.get(
  "/api/codegen",
  h((_req, res) => {
    const report = lastReport ?? runScan();
    res.json({ file: "env.schema.ts", content: generateEnvSchema(report) });
  }),
);

// .env.example codegen — the second half of the Codegen tab toggle.
app.get(
  "/api/codegen/dotenv",
  h((_req, res) => {
    const report = lastReport ?? runScan();
    res.json({ file: ".env.example", content: generateDotenvExample(report) });
  }),
);

// Scan history — newest first; includes the full stored reports for one-click revisit.
app.get(
  "/api/history",
  h((_req, res) => {
    res.json({
      entries: history.map((e) => ({ id: e.id, at: e.at, target: e.target, summary: e.summary, report: e.report })),
    });
  }),
);

// Report export — download the current report as JSON or Markdown.
app.get(
  "/api/export",
  h((req, res) => {
    const report = lastReport ?? runScan();
    const format = req.query.format === "md" ? "md" : "json";
    if (format === "md") {
      res.set("Content-Type", "text/markdown; charset=utf-8");
      res.set("Content-Disposition", 'attachment; filename="envledger-report.md"');
      res.send(reportToMarkdown(report));
      return;
    }
    res.set("Content-Type", "application/json; charset=utf-8");
    res.set("Content-Disposition", 'attachment; filename="envledger-report.json"');
    res.send(JSON.stringify(report, null, 2));
  }),
);

app.get(
  "/api/docs",
  h((_req, res) => {
    const markdown = readFileSync(DOCS_MD, "utf8");
    res.json({ markdown, html: renderMarkdown(markdown) });
  }),
);

function sendIndex(res: express.Response): void {
  let html = readFileSync(join(UI_DIR, "index.html"), "utf8");
  html = html.split("__XT_PORT__").join(String(PORT));
  if (html.includes("__XT_PORT__")) {
    // Template bug guard: placeholders must be replaced exactly once.
    res.status(500).json({ error: "UI template still contains __XT_PORT__ after replacement — template bug" });
    return;
  }
  res.type("html").send(html);
}

app.get("/", h((_req, res) => sendIndex(res)));
app.get("/index.html", h((_req, res) => sendIndex(res)));

app.use(express.static(UI_DIR));

app.use("/api", (_req, res) => {
  res.status(404).json({
    error: "not found",
    hint: "try /api/health, /api/report, POST /api/scan, /api/codegen, /api/codegen/dotenv, /api/history, /api/export?format=json|md, /api/docs",
  });
});

app.listen(PORT, () => {
  console.log(`[envledger] UI + API listening on http://localhost:${PORT}`);
});
