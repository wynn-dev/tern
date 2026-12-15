#!/usr/bin/env bun
/**
 * Why Xcode's App Store export failed, in fixed words only: run by the iOS workflow after a failed export, never
 * otherwise.
 *
 *   bun scripts/export-diagnosis.ts <export.log>
 *
 * `xcodebuild -exportArchive` prints only a generic "Authentication failed … No profiles for … were found" when cloud
 * signing goes wrong, and announces a `.xcdistributionlogs` bundle (in the runner's own temporary folder, not the
 * uploaded `$RUNNER_TEMP/*.log`) whose logs say more. This reads that bundle on the runner and prints only:
 *  - which of a fixed list of categories its logs match (CATEGORIES), and how many lines matched each;
 *  - which recognized HTTP statuses Apple answered with (STATUSES; 500-599 as one `5xx`), and how often;
 *  - which recognized App Store Connect error codes came back (ERROR_CODES), and how often.
 * Nothing it read is ever printed: no strings, URLs, paths, identifiers, headers, bodies, profiles or certificates.
 * It writes no file and always exits 0, so the export's own failure and exit code are what the job reports.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Each category and the phrases Xcode or Apple's services use for it, matched case-insensitively line by line. */
export const CATEGORIES: ReadonlyArray<readonly [string, RegExp]> = [
  ["authentication-failed", /authentication failed|unable to authenticate|session has expired|invalid (?:api )?key|bearer token/i],
  ["cloud-signing-permission", /cloud signing permission|cloud-managed distribution certificate|not (?:been )?(?:given|granted) access to cloud/i],
  ["required-agreement", /required agreement|agreements? (?:is |are )?(?:missing|expired)|REQUIRED_AGREEMENTS/i],
  ["app-id-unavailable", /failed registering bundle identifier|(?:app|bundle) identifier .* (?:cannot be registered|is not available)|no app id/i],
  ["app-group-unavailable", /app group .* (?:is not available|cannot be registered|not registered|does not exist|doesn'?t exist)|no app groups? (?:were |was )?found/i],
  ["app-group-not-assigned", /requires a provisioning profile with the app groups feature|doesn'?t support the .* app groups?\b|app groups? capability .* not enabled/i],
  ["profile-entitlement-mismatch", /profile .* doesn'?t include the .* entitlement|doesn'?t match the entitlements file|entitlements? .* (?:do|does) not match/i],
  ["no-profiles", /no profiles for .* were found/i],
  ["certificate", /no (?:signing )?certificate|maximum number of certificates|certificate .* (?:revoked|expired)|no .*distribution.* certificate/i],
  ["network", /NSURLErrorDomain|internet connection appears to be offline|request timed out|could not connect to the server|network connection was lost/i],
];

/** The HTTP statuses worth telling apart; anything else is ignored. */
export const STATUSES = new Set(["400", "401", "403", "404", "409", "429"]);

/** App Store Connect API error codes (a JSON error's `code`) worth telling apart; anything else is ignored. */
export const ERROR_CODES = new Set([
  "NOT_AUTHORIZED",
  "FORBIDDEN_ERROR",
  "FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED",
  "ENTITY_ERROR",
  "ENTITY_ERROR.ATTRIBUTE.INVALID",
  "ENTITY_ERROR.RELATIONSHIP.INVALID",
  "ENTITY_ERROR.NOT_FOUND",
  "STATE_ERROR",
  "CONFLICT_ERROR",
  "RATE_LIMIT_EXCEEDED",
]);

/** Where an HTTP status shows: an NSHTTPURLResponse's description, or an App Store Connect JSON error. */
const STATUS_PATTERNS = [/Status Code:\s*(\d{3})\b/gi, /"status"\s*:\s*"?(\d{3})\b/gi];
const CODE_PATTERN = /"code"\s*:\s*"([A-Z_.]{3,80})"/g;
/** The announcement in export.log of the logs' bundle, e.g. `Created bundle at path "…/Tern_….xcdistributionlogs".` */
const ANNOUNCEMENT = /Created bundle at path "([^"\n]+\.xcdistributionlogs)"/g;
/** Stop reading after this much: the verbose log can be large, and the answer is in its first errors. */
const MAX_BYTES = 64 * 1024 * 1024;

export type Diagnosis = { categories: Map<string, number>; statuses: Map<string, number>; codes: Map<string, number> };

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

/** What these log texts say, by the fixed lists above. */
export function diagnose(texts: Iterable<string>): Diagnosis {
  const d: Diagnosis = { categories: new Map(), statuses: new Map(), codes: new Map() };
  for (const text of texts) {
    for (const line of text.split("\n")) {
      for (const [name, pattern] of CATEGORIES) if (pattern.test(line)) bump(d.categories, name);
      for (const pattern of STATUS_PATTERNS) {
        for (const [, s] of line.matchAll(pattern)) {
          if (STATUSES.has(s)) bump(d.statuses, s);
          else if (s >= "500" && s <= "599") bump(d.statuses, "5xx");
        }
      }
      for (const [, c] of line.matchAll(CODE_PATTERN)) if (ERROR_CODES.has(c)) bump(d.codes, c);
    }
  }
  return d;
}

/** The report: only names from the fixed lists, and counts. */
export function report(d: Diagnosis | { unavailable: "no-bundle-announced" | "bundle-unreadable" }): string {
  if ("unavailable" in d) return `Export diagnosis: unavailable (${d.unavailable})\n`;
  const list = (m: Map<string, number>) => [...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k}×${n}`).join(", ") || "none";
  return [
    "Export diagnosis (fixed categories from Xcode's distribution logs; nothing they contain is shown):",
    `  categories: ${list(d.categories)}`,
    `  HTTP statuses: ${list(d.statuses)}`,
    `  App Store Connect error codes: ${list(d.codes)}`,
    d.categories.size + d.statuses.size + d.codes.size === 0 ? "  (no recognized signal: Apple's answer was generic)" : null,
  ]
    .filter((l) => l !== null)
    .join("\n") + "\n";
}

/** The newest logs' bundle export.log announces, or null. */
export function announcedBundle(exportLog: string): string | null {
  const paths = [...exportLog.matchAll(ANNOUNCEMENT)].map((m) => m[1]);
  return paths.at(-1) ?? null;
}

/** Every regular file's text in the bundle and its subfolders, up to MAX_BYTES in all. */
function* bundleTexts(dir: string, budget = { left: MAX_BYTES }): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    if (budget.left <= 0) return;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* bundleTexts(path, budget);
    else if (st.isFile()) {
      const bytes = readFileSync(path).subarray(0, budget.left);
      budget.left -= bytes.length;
      yield bytes.toString("utf8");
    }
  }
}

if (import.meta.main) {
  let out: string;
  try {
    const bundle = announcedBundle(readFileSync(process.argv[2] ?? "", "utf8"));
    if (!bundle) out = report({ unavailable: "no-bundle-announced" });
    else {
      try {
        out = report(diagnose(bundleTexts(bundle)));
      } catch {
        out = report({ unavailable: "bundle-unreadable" });
      }
    }
  } catch {
    out = report({ unavailable: "no-bundle-announced" });
  }
  process.stdout.write(out);
}
