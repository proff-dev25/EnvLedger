import { readFileSync } from "node:fs";
import type { Accessor, EnvUsage } from "../types";
import type { NumberCastMap } from "../rules";
import type { WalkFile } from "../walk";

const SCAN_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

const RE_DOT = /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g;
const RE_BRACKET = /process\.env\[(['"])([A-Za-z_][A-Za-z0-9_]*)['"]\]/g;
const RE_IMPORT_META = /import\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g;
const RE_NUMBER_CAST = /(?:Number|parseInt|parseFloat)\s*\(\s*process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g;

export interface UsageScanResult {
  usages: Map<string, EnvUsage[]>;
  numberCasts: NumberCastMap;
  filesScanned: number;
}

export function isUsageFile(rel: string): boolean {
  const dot = rel.lastIndexOf(".");
  if (dot <= rel.lastIndexOf("/")) return false; // no extension
  return SCAN_EXTS.has(rel.slice(dot).toLowerCase());
}

/**
 * Extract env-var USAGE from code files.
 * Regex-based (not AST): fast, dependency-free, deterministic. See docs/DOCS.md
 * §12 for the known limitations (computed keys, dynamic access).
 */
export function scanUsage(files: WalkFile[]): UsageScanResult {
  const usages = new Map<string, EnvUsage[]>();
  const numberCasts: NumberCastMap = new Map();
  const seen = new Set<string>();
  let filesScanned = 0;

  for (const f of files) {
    if (!isUsageFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    filesScanned += 1;

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i += 1) {
      if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    }
    const lineOf = (idx: number): number => {
      let lo = 0;
      let hi = lineStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= idx) lo = mid;
        else hi = mid - 1;
      }
      return lo + 1;
    };

    const add = (key: string, accessor: Accessor, idx: number): void => {
      const line = lineOf(idx);
      const dedupe = `${accessor}|${key}|${f.rel}|${line}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      const arr = usages.get(key) ?? [];
      arr.push({ key, file: f.rel, line, accessor });
      usages.set(key, arr);
    };

    for (const m of text.matchAll(RE_DOT)) add(m[1], "process", m.index ?? 0);
    for (const m of text.matchAll(RE_BRACKET)) add(m[2], "process", m.index ?? 0);
    for (const m of text.matchAll(RE_IMPORT_META)) add(m[1], "import.meta", m.index ?? 0);

    for (const m of text.matchAll(RE_NUMBER_CAST)) {
      const key = m[1];
      if (!numberCasts.has(key)) {
        numberCasts.set(key, { file: f.rel, line: lineOf(m.index ?? 0) });
      }
    }
  }

  return { usages, numberCasts, filesScanned };
}
