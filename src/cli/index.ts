import { Command, CommanderError } from "commander";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../engine/index";
import { findingsTable, getVersion, matrixTable, reportToJson, summaryLines } from "../engine/reporter";
import { generateEnvSchema, generateDotenvExample } from "../engine/codegen";
import { isSeverity, severityRank } from "../engine/types";

class UsageError extends Error {}

function failUsage(message: string): never {
  throw new UsageError(message);
}

/**
 * PATH RULE (hard requirement): every path EnvLedger resolves — scan targets,
 * --out and --baseline files — is anchored to the package root via
 * import.meta.url, NEVER process.cwd(), so the CLI behaves identically no
 * matter where it is invoked from. Relative arguments resolve against the
 * EnvLedger package directory; pass absolute paths to audit external repos.
 */
const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function resolveUserPath(input: string): string {
  return resolve(PACKAGE_ROOT, input);
}

function resolveScanDir(input: string): string {
  const abs = resolveUserPath(input);
  if (!existsSync(abs)) failUsage(`scan target does not exist: ${input}`);
  if (!statSync(abs).isDirectory()) failUsage(`scan target is not a directory: ${input}`);
  return abs;
}

function resolveOutFile(file: string): string {
  return resolveUserPath(file);
}

function loadBaselineIds(file: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolveUserPath(file), "utf8"));
  } catch {
    failUsage(`cannot read baseline file (expected a JSON array of ids or {"ids":[...]}): ${file}`);
  }
  if (Array.isArray(raw)) return raw.map((id) => String(id));
  if (raw && typeof raw === "object" && Array.isArray((raw as { ids?: unknown }).ids)) {
    return (raw as { ids: unknown[] }).ids.map((id) => String(id));
  }
  failUsage(`baseline file format invalid (expected array of ids or {"ids":[...]}): ${file}`);
}

const VERSION = getVersion();

const program = new Command();

program
  .name("envledger")
  .description(
    "The environment-variable contract for your entire repository — drift matrix, severity-scored findings, CI gate, zod codegen.",
  )
  .version(VERSION, "-V, --version", "output the version number")
  .exitOverride();

program.addHelpText(
  "after",
  `
Examples:
  $ envledger scan .
  $ envledger scan fixtures/demo-app --json
  $ envledger scan . --out report.json
  $ envledger audit . --max-severity high
  $ envledger audit . --baseline .envledger-baseline.json
  $ envledger baseline fixtures/demo-app --out /tmp/el-baseline.json
  $ envledger matrix fixtures/demo-app
  $ envledger codegen . --out src/env.schema.ts
  $ envledger dotenv . --out .env.example
  $ envledger demo

Exit codes:
  0  clean / within gate / demo golden matched
  1  audit gate failed / demo golden mismatch
  2  usage error
`,
);

/** Golden outcome of fixtures/demo-app — must stay in sync with README + docs/DOCS.md. */
const GOLDEN = {
  findings: 12,
  bySeverity: { critical: 4, high: 3, medium: 0, low: 2, info: 3 },
  byCode: { E001: 3, E002: 2, E003: 3, E004: 1, E005: 3 },
};

program
  .command("scan")
  .description("scan a directory and print the drift report (always exits 0)")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the full report as JSON instead of tables")
  .option("--out <file>", "write the report JSON to this file")
  .action((dir: string, opts: { json?: boolean; out?: string }) => {
    const report = scan(resolveScanDir(dir));
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, reportToJson(report));
    }
    if (opts.json) {
      process.stdout.write(reportToJson(report));
      return;
    }
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log("Findings");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log("Drift matrix");
    console.log(matrixTable(report).join("\n"));
    if (opts.out) console.log(`\nreport written to ${resolveOutFile(opts.out)}`);
  });

program
  .command("audit")
  .description("scan, then exit 1 if any finding at severity >= --max-severity survives the baseline")
  .argument("[dir]", "directory to scan", ".")
  .option("--max-severity <level>", "severity that fails the gate: critical|high|medium|low|info", "high")
  .option("--baseline <file>", "baseline JSON (array of ids or {ids:[...]}) to exclude")
  .action((dir: string, opts: { maxSeverity?: string; baseline?: string }) => {
    const level = opts.maxSeverity ?? "high";
    if (!isSeverity(level)) failUsage(`invalid --max-severity "${level}" (use critical|high|medium|low|info)`);
    const gate = severityRank(level);
    const report = scan(resolveScanDir(dir));
    const baselineIds = new Set<string>(opts.baseline ? loadBaselineIds(opts.baseline) : []);
    const failing = report.findings.filter((f) => severityRank(f.severity) <= gate && !baselineIds.has(f.id));
    if (failing.length > 0) {
      console.log(findingsTable(report, failing).join("\n"));
      console.error(`\n✗ audit gate failed: ${failing.length} finding(s) at severity >= ${level}`);
      process.exitCode = 1;
      return;
    }
    const excluded = report.findings.filter((f) => severityRank(f.severity) <= gate && baselineIds.has(f.id)).length;
    const note = excluded > 0 ? ` (${excluded} excluded by baseline)` : "";
    console.log(
      `✓ audit passed: 0 finding(s) at severity >= ${level}${note} · ${report.stats.total} total finding(s) in report`,
    );
  });

program
  .command("baseline")
  .description("write the current finding ids as a baseline file")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "baseline output path", ".envledger-baseline.json")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const ids = report.findings.map((f) => f.id).sort();
    const outPath = resolveOutFile(opts.out ?? ".envledger-baseline.json");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ ids }, null, 2)}\n`);
    console.log(`baseline written: ${outPath} (${ids.length} finding id(s))`);
  });

program
  .command("matrix")
  .description("print the env drift matrix (keys × declaration sources)")
  .argument("[dir]", "directory to scan", ".")
  .action((dir: string) => {
    const report = scan(resolveScanDir(dir));
    console.log(matrixTable(report).join("\n"));
  });

program
  .command("codegen")
  .description("generate a zod env.schema.ts from the scanned usage")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write env.schema.ts to this file instead of stdout")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const schema = generateEnvSchema(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, schema);
      console.log(`env.schema.ts written: ${outPath}`);
    } else {
      process.stdout.write(schema);
    }
  });

program
  .command("dotenv")
  .description("generate a ready-to-commit .env.example from the scanned usage")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write .env.example to this file instead of stdout")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const dotenv = generateDotenvExample(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, dotenv);
      console.log(`.env.example written: ${outPath}`);
    } else {
      process.stdout.write(dotenv);
    }
  });

program
  .command("demo")
  .description("scan fixtures/demo-app and verify golden finding counts (exit 1 on mismatch)")
  .action(() => {
    const FIXTURE_DIR = resolve(PACKAGE_ROOT, "fixtures", "demo-app");
    const report = scan(FIXTURE_DIR);
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log("Findings");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log("Golden verification (fixtures/demo-app):");
    const byCode: Record<string, number> = {};
    for (const f of report.findings) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
    const checks: Array<[string, boolean, string]> = [
      ["findings", report.stats.total === GOLDEN.findings, `${report.stats.total} (expected ${GOLDEN.findings})`],
      ...Object.entries(GOLDEN.bySeverity).map(
        ([sev, n]) =>
          [
            `severity ${sev}`,
            report.stats.bySeverity[sev as keyof typeof report.stats.bySeverity] === n,
            `${report.stats.bySeverity[sev as keyof typeof report.stats.bySeverity]} (expected ${n})`,
          ] as [string, boolean, string],
      ),
      ...Object.entries(GOLDEN.byCode).map(
        ([code, n]) =>
          [`rule ${code}`, (byCode[code] ?? 0) === n, `${byCode[code] ?? 0} (expected ${n})`] as [
            string,
            boolean,
            string,
          ],
      ),
    ];
    let allOk = true;
    for (const [name, ok, actual] of checks) {
      allOk = allOk && ok;
      console.log(`  ${ok ? "✓" : "✗"} ${name}: ${actual}`);
    }
    if (allOk) {
      console.log("\n✓ golden outcome verified — README and docs match reality");
      process.exitCode = 0;
    } else {
      console.log("\n✗ golden MISMATCH — update GOLDEN in src/cli/index.ts, README and docs");
      process.exitCode = 1;
    }
  });

async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      process.exitCode = err.code === "commander.helpDisplayed" || err.code === "commander.version" ? 0 : 2;
      return;
    }
    const message = err instanceof UsageError ? err.message : err instanceof Error ? err.message : String(err);
    console.error(`envledger: ${message}`);
    process.exitCode = 2;
  }
}

void main();
