import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { walk } from "./walk";
import { isUsageFile, scanUsage } from "./scanners/usage";
import { isEnvFile, scanEnvFiles } from "./scanners/envFiles";
import { isComposeFile, scanCompose } from "./scanners/compose";
import { isDockerfile, scanDockerfiles } from "./scanners/dockerfile";
import { isWorkflowFile, scanWorkflows } from "./scanners/workflows";
import { applyRules, isSecretKey } from "./rules";
import { getVersion } from "./reporter";
import type { EnvDeclaration, EnvLedgerReport, EnvUsage, MatrixRow } from "./types";

/**
 * scan(dir) → EnvLedgerReport
 * Orchestrates: walk → scanners → rules → matrix → stats.
 * Deterministic: same input directory ⇒ same keys, findings, ids and order.
 * (meta.generatedAt is the only wall-clock field, by design.)
 */
export function scan(dirInput: string): EnvLedgerReport {
  const dir = resolve(dirInput);
  if (!existsSync(dir)) throw new Error(`scan target does not exist: ${dir}`);
  const st = statSync(dir);
  if (!st.isDirectory()) throw new Error(`scan target is not a directory: ${dir}`);

  const files = walk(dir);

  const usage = scanUsage(files);
  const declarations: EnvDeclaration[] = [];
  declarations.push(...scanEnvFiles(files));
  const compose = scanCompose(dir, files);
  declarations.push(...compose.decls);
  declarations.push(...scanDockerfiles(files));
  declarations.push(...scanWorkflows(files));

  const declarationsByKey = new Map<string, EnvDeclaration[]>();
  for (const d of declarations) {
    const arr = declarationsByKey.get(d.key) ?? [];
    arr.push(d);
    declarationsByKey.set(d.key, arr);
  }

  const usagesByKey = new Map<string, EnvUsage[]>();
  for (const [key, list] of usage.usages) usagesByKey.set(key, list);

  const { findings, typeGuessByKey } = applyRules({
    usages: usagesByKey,
    declarations: declarationsByKey,
    numberCasts: usage.numberCasts,
  });

  const findingIdsByKey = new Map<string, string[]>();
  for (const f of findings) {
    if (!f.key) continue;
    const arr = findingIdsByKey.get(f.key) ?? [];
    arr.push(f.id);
    findingIdsByKey.set(f.key, arr);
  }

  const allKeys = [...new Set([...usagesByKey.keys(), ...declarationsByKey.keys()])].sort();
  const keys: MatrixRow[] = allKeys.map((key) => {
    const usages = usagesByKey.get(key) ?? [];
    const decls = declarationsByKey.get(key) ?? [];
    return {
      key,
      used: usages.length > 0,
      usedIn: [...new Set(usages.map((u) => `${u.file}:${u.line}`))].sort(),
      declaredIn: {
        example: decls.some((d) => d.source === "example"),
        dotenv: decls.some((d) => d.source === "dotenv"),
        compose: decls.some((d) => d.source === "compose"),
        dockerfile: decls.some((d) => d.source === "dockerfile"),
        workflow: decls.some((d) => d.source === "workflow"),
      },
      typeGuess: typeGuessByKey.get(key),
      secret: isSecretKey(key) || decls.some((d) => d.secret),
      findings: findingIdsByKey.get(key) ?? [],
    };
  });

  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byCode: Record<string, number> = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCode[f.code] = (byCode[f.code] ?? 0) + 1;
  }

  const declarationFiles = files.filter(
    (f) => isEnvFile(f.rel) || isComposeFile(f.rel) || isDockerfile(f.rel) || isWorkflowFile(f.rel),
  ).length;

  return {
    meta: {
      tool: "envledger",
      version: getVersion(),
      generatedAt: new Date().toISOString(),
      dir,
      filesScanned: usage.filesScanned + declarationFiles + compose.extraFiles,
    },
    keys,
    findings,
    stats: { total: findings.length, bySeverity, byCode },
  };
}
