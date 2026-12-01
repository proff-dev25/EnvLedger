/**
 * EnvLedger — shared types for the scanning engine.
 * Everything the scanners, rules, reporter, CLI and server exchange lives here.
 */

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low", "info"] as const;

/** Lower rank = worse severity. Deterministic ordering helper. */
export function severityRank(sev: Severity): number {
  return SEVERITY_ORDER.indexOf(sev);
}

export function isSeverity(v: string): v is Severity {
  return (SEVERITY_ORDER as readonly string[]).includes(v);
}

export type Accessor = "process" | "import.meta";

export type DeclarationSource = "dotenv" | "example" | "compose" | "dockerfile" | "workflow";

export type TypeGuess = "string" | "number" | "boolean" | "url";

export interface EnvUsage {
  key: string;
  /** Path relative to the scanned root (posix separators). */
  file: string;
  line: number;
  accessor: Accessor;
  /** Optional service context (reserved for per-service reporting). */
  service?: string;
}

export interface EnvDeclaration {
  key: string;
  source: DeclarationSource;
  /** Path relative to the scanned root (posix separators). */
  file: string;
  line: number;
  value?: string;
  secret: boolean;
}

export interface Finding {
  /** Stable id, e.g. "E001:PAYMENTS_WEBHOOK_SECRET:src/payments.ts:5" */
  id: string;
  code: string;
  severity: Severity;
  title: string;
  message: string;
  fix: string;
  key?: string;
  file?: string;
  line?: number;
}

export interface MatrixRow {
  key: string;
  used: boolean;
  usedIn: string[];
  declaredIn: {
    example: boolean;
    dotenv: boolean;
    compose: boolean;
    dockerfile: boolean;
    workflow: boolean;
  };
  typeGuess?: TypeGuess;
  secret: boolean;
  /** ids of findings attached to this key */
  findings: string[];
}

export interface EnvLedgerReport {
  meta: {
    tool: "envledger";
    version: string;
    generatedAt: string;
    dir: string;
    filesScanned: number;
  };
  keys: MatrixRow[];
  findings: Finding[];
  stats: {
    total: number;
    bySeverity: { critical: number; high: number; medium: number; low: number; info: number };
    byCode: Record<string, number>;
  };
}
