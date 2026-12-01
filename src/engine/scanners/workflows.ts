import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { findKeyLine } from "./compose";
import { isSecretKey } from "../rules";
import type { EnvDeclaration } from "../types";
import type { WalkFile } from "../walk";

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const REF_RE = /\$\{\{\s*(secrets|vars)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function isWorkflowFile(rel: string): boolean {
  return rel.startsWith(".github/workflows/") && /\.ya?ml$/i.test(rel);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Recursively collect every `env:` mapping (top-level, jobs.*, steps.* …). */
function collectEnvEntries(node: unknown, out: Array<{ key: string; value?: string }>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectEnvEntries(item, out);
    return;
  }
  if (!isPlainObject(node)) return;
  const env = node["env"];
  if (isPlainObject(env)) {
    for (const [key, value] of Object.entries(env)) {
      if (!KEY_RE.test(key)) continue;
      out.push({ key, value: value === null || value === undefined ? undefined : String(value) });
    }
  }
  for (const value of Object.values(node)) collectEnvEntries(value, out);
}

function lineOfIndex(text: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Scan .github/workflows/*.yml|yaml:
 * - every `env:` block (any nesting depth) → declaration (secret if the key is
 *   secret-classified or the value references secrets.*)
 * - every `${{ secrets.X }}` / `${{ vars.X }}` reference anywhere in the file
 *   (secrets.X → always secret=true; vars.X → secret if the name is secret-classified)
 */
export function scanWorkflows(files: WalkFile[]): EnvDeclaration[] {
  const decls: EnvDeclaration[] = [];
  for (const f of files) {
    if (!isWorkflowFile(f.rel)) continue;
    let raw: string;
    try {
      raw = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    let doc: unknown;
    try {
      doc = yaml.load(raw);
    } catch {
      continue;
    }
    const rawLines = raw.split(/\r?\n/);
    const byKey = new Map<string, EnvDeclaration>();

    const envEntries: Array<{ key: string; value?: string }> = [];
    collectEnvEntries(doc, envEntries);
    for (const e of envEntries) {
      if (byKey.has(e.key)) continue;
      byKey.set(e.key, {
        key: e.key,
        source: "workflow",
        file: f.rel,
        line: findKeyLine(rawLines, e.key),
        value: e.value,
        secret: isSecretKey(e.key, e.value) || (e.value !== undefined && /\bsecrets\./.test(e.value)),
      });
    }

    for (const m of raw.matchAll(REF_RE)) {
      const key = m[2];
      if (byKey.has(key)) continue;
      byKey.set(key, {
        key,
        source: "workflow",
        file: f.rel,
        line: lineOfIndex(raw, m.index ?? 0),
        secret: m[1] === "secrets" ? true : isSecretKey(key),
      });
    }

    decls.push(...byKey.values());
  }
  return decls;
}
