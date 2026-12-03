/**
 * What inlinr.com says about this plugin in a heartbeats response (THI-2525):
 * its newest release, and the fixes the version that sent lacks. Kept in
 * `claude-code.json` for `/inlinr:status`.
 */

export type Fix = "privacy" | "tracking";

export type Latest = { version: string; fixes: Fix[] };

/** `latest` from a response body or the saved file; null when absent or malformed. */
export function readLatest(body: unknown): Latest | null {
  const raw = (body as { latest?: unknown } | null)?.latest as
    | { version?: unknown; fixes?: unknown }
    | null
    | undefined;
  if (!raw || typeof raw.version !== "string") return null;
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(raw.version)) return null;
  const fixes = Array.isArray(raw.fixes)
    ? raw.fixes.filter((f): f is Fix => f === "privacy" || f === "tracking")
    : [];
  return { version: raw.version, fixes };
}

/** -1, 0 or 1, numerically per part: 0.10.0 is after 0.9.2. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

const FIX_TEXT: Record<Fix, string> = {
  privacy: "privacy fix",
  tracking: "tracking fix",
};

/**
 * The lines `/inlinr:status` adds under the version when a newer one is
 * out, or none. The fixes were those of the version that sent: once the
 * running one is the latest or newer, there is nothing to say.
 */
export function updateLines(running: string, latest: Latest | null): string[] {
  if (!latest || compareVersions(latest.version, running) <= 0) return [];
  const fixes = latest.fixes.map((f) => FIX_TEXT[f]);
  const what = fixes.length ? ` (${fixes.join(", ")})` : "";
  return [
    `${latest.version} is out${what}. To update:`,
    "claude plugin update inlinr@inlinr, then restart Claude Code",
    "(in a cloud session: claude.ai → Plugins → Manage marketplaces → Check for updates)",
  ];
}
