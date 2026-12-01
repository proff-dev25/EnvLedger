import type { EnvDeclaration, EnvUsage, Finding, TypeGuess } from "./types";

/** Map of key → first `Number(process.env.KEY)`-style cast site. */
export type NumberCastMap = Map<string, { file: string; line: number }>;

export interface RulesInput {
  usages: Map<string, EnvUsage[]>;
  declarations: Map<string, EnvDeclaration[]>;
  numberCasts: NumberCastMap;
}

export interface RulesOutput {
  findings: Finding[];
  typeGuessByKey: Map<string, TypeGuess>;
}

const SECRET_NAME_RE = /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|AWS_|CREDENTIAL|SIGNING)/i;
const SECRET_VALUE_PREFIXES = ["sk_live", "sk_test", "ghp_", "AKIA", "xox"];
/**
 * Framework vars excluded from E002 (kept in the matrix).
 * NODE_ENV + npm_* are injected by tooling everywhere; PORT is deliberately
 * treated like any other user variable.
 */
const FRAMEWORK_KEYS = new Set(["NODE_ENV"]);

/**
 * Secret classification: key NAME matches well-known secret patterns, or the VALUE
 * looks like a real provider key (sk_live/…, ghp_/…, AKIA…, xox…).
 */
export function isSecretKey(key: string, value?: string): boolean {
  if (SECRET_NAME_RE.test(key)) return true;
  if (value !== undefined) {
    const v = value.trim();
    if (SECRET_VALUE_PREFIXES.some((p) => v.startsWith(p))) return true;
  }
  return false;
}

/**
 * A placeholder is safe in .env.example: empty, <like-this>, or whole-value
 * changeme / xxx / example / your-… tokens. Substring matches are rejected so
 * values like sk_live_…NeverCommitThis are not falsely treated as placeholders.
 */
export function isPlaceholderValue(value: string | undefined): boolean {
  if (value === undefined) return true;
  const v = value.trim();
  if (v === "") return true;
  if (/^<.*>$/.test(v)) return true;
  if (/^(changeme|xxx|example)$/i.test(v)) return true;
  if (/^your[-_].+/i.test(v)) return true;
  return false;
}

/**
 * Best-effort type guess from a declaration value.
 * URL detection is deliberately limited to http(s):// — DB/queue connection strings
 * (postgres://, redis://) carry their own semantics and must not be flagged as "url".
 */
export function guessTypeFromValue(value: string | undefined): TypeGuess | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  if (v === "") return undefined;
  if (/^-?\d+(\.\d+)?$/.test(v)) return "number";
  if (/^(true|false)$/i.test(v)) return "boolean";
  if (/^https?:\/\//i.test(v)) return "url";
  return undefined;
}

function sortDecls(decls: EnvDeclaration[]): EnvDeclaration[] {
  return [...decls].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

function sortUsages(usages: EnvUsage[]): EnvUsage[] {
  return [...usages].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/**
 * All finding rules — pure functions over (usages, declarations, numberCasts).
 * Same input ⇒ same findings, same ids, same order (code → key → file → line).
 */
export function applyRules(input: RulesInput): RulesOutput {
  const findings: Finding[] = [];
  const typeGuessByKey = new Map<string, TypeGuess>();
  const { usages, declarations, numberCasts } = input;

  const usedKeys = [...usages.keys()].sort();
  const declaredKeys = [...declarations.keys()].sort();
  const allKeys = [...new Set([...usedKeys, ...declaredKeys])].sort();

  const e001Keys = new Set<string>();
  const e003Keys = new Set<string>();
  const e006Keys = new Set<string>();

  // ── E001 — used but undeclared (critical) ────────────────────────────────
  for (const key of usedKeys) {
    const decls = declarations.get(key);
    if (decls && decls.length > 0) continue;
    const first = sortUsages(usages.get(key) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `E001:${key}:${first.file}:${first.line}`,
      code: "E001",
      severity: "critical",
      title: `Used but undeclared: ${key}`,
      message: `${key} is read in code (${first.file}:${first.line}) but is not declared in any .env file, docker-compose service, Dockerfile or CI workflow — deployments will boot with undefined.`,
      fix: `Add ${key} to .env.example and your deployment config — this is a production incident waiting to happen.`,
      key,
      file: first.file,
      line: first.line,
    });
    e001Keys.add(key);
  }

  // ── E004 — real-looking secret committed in .env.example (critical) ─────
  for (const key of declaredKeys) {
    const ex = sortDecls((declarations.get(key) ?? []).filter((d) => d.source === "example"))[0];
    if (!ex) continue;
    if (!ex.secret || isPlaceholderValue(ex.value)) continue;
    findings.push({
      id: `E004:${key}:${ex.file}:${ex.line}`,
      code: "E004",
      severity: "critical",
      title: `Real-looking secret committed in .env.example: ${key}`,
      message: `${key} is secret-classified and ${ex.file}:${ex.line} holds a non-placeholder value. Example files get committed to git — treat this value as leaked.`,
      fix: "Replace with a placeholder; rotate the leaked value.",
      key,
      file: ex.file,
      line: ex.line,
    });
  }

  // ── E003 — required secret declared outside .env.example (high) ─────────
  // Scope: keys that MUST exist everywhere — secret-classified keys and anything
  // declared in CI workflows (secrets.X / vars.X / env:). Non-secret, non-CI
  // compose/dockerfile keys are handled by E002/E001 instead.
  for (const key of declaredKeys) {
    if (key === "NODE_ENV" || e001Keys.has(key)) continue;
    const decls = declarations.get(key) ?? [];
    if (decls.some((d) => d.source === "example")) continue;
    const nonExample = sortDecls(decls.filter((d) => d.source !== "example"));
    if (nonExample.length === 0) continue;
    const required = isSecretKey(key) || nonExample.some((d) => d.secret || d.source === "workflow");
    if (!required) continue;
    const first = nonExample[0];
    const sources = [...new Set(nonExample.map((d) => d.source))].join(", ");
    findings.push({
      id: `E003:${key}:${first.file}:${first.line}`,
      code: "E003",
      severity: "high",
      title: `Required secret missing from .env.example: ${key}`,
      message: `${key} is declared in ${sources} (${first.file}:${first.line}) but is absent from .env.example — anyone booting from the example file will miss it.`,
      fix: `Add ${key} to .env.example — new devs will miss it.`,
      key,
      file: first.file,
      line: first.line,
    });
    e003Keys.add(key);
  }

  // ── E006 — stale example-only entry (medium) ─────────────────────────────
  for (const key of declaredKeys) {
    if (usages.has(key)) continue;
    const decls = declarations.get(key) ?? [];
    if (decls.length === 0) continue;
    const exampleOnly = decls.every((d) => d.source === "example");
    if (!exampleOnly) continue;
    const first = sortDecls(decls)[0];
    findings.push({
      id: `E006:${key}:${first.file}:${first.line}`,
      code: "E006",
      severity: "medium",
      title: `Stale example entry: ${key}`,
      message: `${key} exists only in ${first.file}:${first.line} and is not read anywhere in the code — likely a leftover from removed config.`,
      fix: "Stale example entry.",
      key,
      file: first.file,
      line: first.line,
    });
    e006Keys.add(key);
  }

  // ── E002 — declared but unused (low) ─────────────────────────────────────
  for (const key of declaredKeys) {
    if (usages.has(key)) continue;
    if (FRAMEWORK_KEYS.has(key) || key.startsWith("npm_")) continue;
    if (e003Keys.has(key) || e006Keys.has(key)) continue; // more specific rule owns this key
    const first = sortDecls(declarations.get(key) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `E002:${key}:${first.file}:${first.line}`,
      code: "E002",
      severity: "low",
      title: `Declared but unused: ${key}`,
      message: `${key} is declared in ${first.file}:${first.line} but never read in code — dead config drifting between environments.`,
      fix: "Remove dead config.",
      key,
      file: first.file,
      line: first.line,
    });
  }

  // ── E005 — type guess (info) + row.typeGuess ─────────────────────────────
  // Declaration values win over Number()-cast usage sites; number > boolean > url.
  const GUESS_PRIORITY: TypeGuess[] = ["number", "boolean", "url"];
  for (const key of allKeys) {
    const decls = sortDecls(declarations.get(key) ?? []);
    const guessSite = new Map<TypeGuess, EnvDeclaration>();
    for (const d of decls) {
      const g = guessTypeFromValue(d.value);
      if (g && !guessSite.has(g)) guessSite.set(g, d);
    }
    let guess: TypeGuess | undefined;
    let loc: { file: string; line: number } | undefined;
    for (const g of GUESS_PRIORITY) {
      const d = guessSite.get(g);
      if (d) {
        guess = g;
        loc = { file: d.file, line: d.line };
        break;
      }
    }
    if (!guess) {
      const cast = numberCasts.get(key);
      if (cast) {
        guess = "number";
        loc = { file: cast.file, line: cast.line };
      }
    }
    if (!guess || !loc) continue;
    typeGuessByKey.set(key, guess);
    findings.push({
      id: `E005:${key}:${loc.file}:${loc.line}`,
      code: "E005",
      severity: "info",
      title: `Type guess for ${key}: ${guess}`,
      message: `${key} looks like a ${guess} (evidence at ${loc.file}:${loc.line}); raw env values are strings unless you validate at boot.`,
      fix: "Generate a zod schema with envledger codegen for boot-time validation.",
      key,
      file: loc.file,
      line: loc.line,
    });
  }

  findings.sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    const ka = a.key ?? "";
    const kb = b.key ?? "";
    if (ka !== kb) return ka < kb ? -1 : 1;
    const fa = a.file ?? "";
    const fb = b.file ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    return (a.line ?? 0) - (b.line ?? 0);
  });

  return { findings, typeGuessByKey };
}
