// Analytics beacon — optional telemetry, safe to disable.
const analyticsId = process.env.ANALYTICS_ID;
const legacyMode = process.env.LEGACY_MODE === "true";

export function track(event: string): void {
  if (!analyticsId || legacyMode) return;
  console.log(`[analytics] ${event}`);
}
