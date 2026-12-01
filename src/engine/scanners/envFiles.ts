import { readFileSync } from "node:fs";
import { isSecretKey } from "../rules";
import type { DeclarationSource, EnvDeclaration } from "../types";
import type { WalkFile } from "../walk";

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const EXAMPLE_NAMES = new Set([".env.example"]);
const DOTENV_NAMES = new Set([".env", ".env.local", ".env.production"]);

export function isEnvFile(rel: string): boolean {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  return EXAMPLE_NAMES.has(base) || DOTENV_NAMES.has(base);
}

function sourceForBase(base: string): DeclarationSource | undefined {
  if (EXAMPLE_NAMES.has(base)) return "example";
  if (DOTENV_NAMES.has(base)) return "dotenv";
  return undefined;
}

/**
 * KEY=VALUE line parser shared by .env files and compose `env_file` references.
 * Ignores blank lines and `#` comments, strips an optional `export ` prefix,
 * trims values, and strips one layer of matching quotes.
 */
export function parseEnvText(text: string, file: string, source: DeclarationSource): EnvDeclaration[] {
  const decls: EnvDeclaration[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i].trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!KEY_RE.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    decls.push({
      key,
      source,
      file,
      line: i + 1,
      value: value === "" ? undefined : value,
      secret: isSecretKey(key, value),
    });
  }
  return decls;
}

/** Scan .env.example (source "example") and .env/.env.local/.env.production (source "dotenv"). */
export function scanEnvFiles(files: WalkFile[]): EnvDeclaration[] {
  const decls: EnvDeclaration[] = [];
  for (const f of files) {
    const base = f.rel.slice(f.rel.lastIndexOf("/") + 1);
    const source = sourceForBase(base);
    if (!source) continue;
    let raw: string;
    try {
      raw = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    decls.push(...parseEnvText(raw, f.rel, source));
  }
  return decls;
}
