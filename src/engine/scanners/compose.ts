import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import yaml from "js-yaml";
import { isSecretKey } from "../rules";
import { parseEnvText } from "./envFiles";
import type { EnvDeclaration } from "../types";
import type { WalkFile } from "../walk";

const COMPOSE_RE = /^(docker-)?compose[^/]*\.ya?ml$/i;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isComposeFile(rel: string): boolean {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  return COMPOSE_RE.test(base);
}

/** Find the first raw-text line that declares `key` (list form `- KEY=…` or map form `KEY: …`). */
export function findKeyLine(rawLines: string[], key: string): number {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^\\s*-?\\s*${esc}(?:\\s*[=:]|\\s*$)`);
  for (let i = 0; i < rawLines.length; i += 1) {
    if (re.test(rawLines[i])) return i + 1;
  }
  return 1;
}

export interface ComposeScanResult {
  decls: EnvDeclaration[];
  /** count of env_file references actually parsed (extra declaration files) */
  extraFiles: number;
}

/**
 * Scan docker-compose*.yml / compose*.yml:
 * - services.*.environment in BOTH list form (`- KEY`, `- KEY=value`) and map form
 * - services.*.env_file references (parsed as KEY=VALUE files, source "compose")
 */
export function scanCompose(rootAbs: string, files: WalkFile[]): ComposeScanResult {
  const decls: EnvDeclaration[] = [];
  const seen = new Set<string>();
  let extraFiles = 0;

  const addDecl = (key: string, value: string | undefined, file: string, rawLines: string[]): void => {
    if (!KEY_RE.test(key)) return;
    const line = findKeyLine(rawLines, key);
    const dedupe = `${key}|${file}|${line}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    decls.push({ key, source: "compose", file, line, value, secret: isSecretKey(key, value) });
  };

  for (const f of files) {
    if (!isComposeFile(f.rel)) continue;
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
      continue; // invalid YAML — skip, never crash the scan
    }
    const rawLines = raw.split(/\r?\n/);
    const services = (doc as { services?: unknown } | null)?.services;
    if (!services || typeof services !== "object" || Array.isArray(services)) continue;

    for (const svc of Object.values(services as Record<string, unknown>)) {
      if (!svc || typeof svc !== "object" || Array.isArray(svc)) continue;
      const service = svc as Record<string, unknown>;

      const env = service["environment"];
      if (Array.isArray(env)) {
        for (const item of env) {
          if (typeof item !== "string") continue;
          const eq = item.indexOf("=");
          const key = (eq >= 0 ? item.slice(0, eq) : item).trim();
          const value = eq >= 0 ? item.slice(eq + 1).trim() : undefined;
          addDecl(key, value === "" || value === undefined ? undefined : value, f.rel, rawLines);
        }
      } else if (env && typeof env === "object") {
        for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
          addDecl(key, value === null || value === undefined ? undefined : String(value), f.rel, rawLines);
        }
      }

      const envFile = service["env_file"];
      const refs: string[] = [];
      if (typeof envFile === "string") refs.push(envFile);
      else if (Array.isArray(envFile)) {
        for (const r of envFile) if (typeof r === "string") refs.push(r);
      }
      for (const ref of refs) {
        const refAbs = isAbsolute(ref) ? ref : join(dirname(f.abs), ref);
        let rawRef: string;
        try {
          rawRef = readFileSync(refAbs, "utf8");
        } catch {
          continue; // missing env_file — skip
        }
        extraFiles += 1;
        const refRel = relative(rootAbs, refAbs).split("\\").join("/");
        decls.push(...parseEnvText(rawRef, refRel, "compose"));
      }
    }
  }

  return { decls, extraFiles };
}
