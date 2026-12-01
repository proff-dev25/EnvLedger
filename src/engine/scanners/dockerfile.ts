import { readFileSync } from "node:fs";
import { isSecretKey } from "../rules";
import type { EnvDeclaration } from "../types";
import type { WalkFile } from "../walk";

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DIRECTIVE_RE = /^(ENV|ARG)\s+(.*)$/;

export function isDockerfile(rel: string): boolean {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  return base === "Dockerfile" || base.startsWith("Dockerfile.");
}

/** Scan Dockerfiles for ENV / ARG lines → key (and value when `KEY=value`). */
export function scanDockerfiles(files: WalkFile[]): EnvDeclaration[] {
  const decls: EnvDeclaration[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    if (!isDockerfile(f.rel)) continue;
    let raw: string;
    try {
      raw = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = DIRECTIVE_RE.exec(lines[i].trim());
      if (!m) continue;
      const tokens = m[2].split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const eq = token.indexOf("=");
        const key = eq > 0 ? token.slice(0, eq) : token;
        const value = eq > 0 ? token.slice(eq + 1) : undefined;
        if (!KEY_RE.test(key)) continue;
        const dedupe = `${key}|${f.rel}|${i + 1}`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        decls.push({
          key,
          source: "dockerfile",
          file: f.rel,
          line: i + 1,
          value: value === "" || value === undefined ? undefined : value,
          secret: isSecretKey(key, value),
        });
      }
    }
  }
  return decls;
}
