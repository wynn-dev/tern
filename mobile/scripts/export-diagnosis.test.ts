import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { announcedBundle, diagnose, report } from "./export-diagnosis";

// Synthetic only: made-up team, bundle, group, key and paths, shaped like Xcode's distribution logs. Every one of
// these strings must stay out of the report.
const CANARIES = [
  "ZZ9TEAM000",
  "example.synthetic.app",
  "group.example.synthetic.app.widgets",
  "AuthKey_SYNTHETIC0",
  "eyJhbGciOiJFUzI1NiJ9.synthetic",
  "developerservices.example.invalid",
  "/var/folders/zz/synthetic",
  "Synthetic_2026-12-15",
];
const BUNDLE_LINE = (dir: string) =>
  `2026-12-15 15:32:31.000 xcodebuild[1:2] [MT] IDEDistribution: -[IDEDistributionLogging _createLoggingBundleAtPath:]: Created bundle at path "${dir}".`;

const GENERIC = `
error: exportArchive: Authentication failed for "example.synthetic.app" (team ZZ9TEAM000)
Check that the bearer token AuthKey_SYNTHETIC0 eyJhbGciOiJFUzI1NiJ9.synthetic is valid.
error: exportArchive: No profiles for 'example.synthetic.app' were found
error: exportArchive: No profiles for 'example.synthetic.app.widgets' were found
`;
const PERMISSION = `
Request: <NSMutableURLRequest: 0x1> { URL: https://developerservices.example.invalid/v1/certificates?team=ZZ9TEAM000 }
Response: <NSHTTPURLResponse: 0x2> { URL: https://developerservices.example.invalid/v1/certificates } { Status Code: 403, Headers {
{"errors":[{"status":"403","code":"FORBIDDEN_ERROR","detail":"Cloud signing permission error for ZZ9TEAM000"}]}
Error Domain=IDEDistributionSigningAssetStepErrorDomain Code=0 "Cloud signing permission error" UserInfo={NSLocalizedDescription=You haven't been given access to cloud-managed distribution certificates.}
`;
const GROUP = `
Response: <NSHTTPURLResponse: 0x3> { URL: https://developerservices.example.invalid/v1/profiles } { Status Code: 409, Headers {
{"errors":[{"status":"409","code":"ENTITY_ERROR.ATTRIBUTE.INVALID","detail":"group.example.synthetic.app.widgets"},{"status":"409","code":"SYNTHETIC_UNKNOWN_CODE"}]}
Error Domain=IDEProvisioningErrorDomain Code=9 "\\"Synthetic.appex\\" requires a provisioning profile with the App Groups feature."
Provisioning profile "iOS Team Store Provisioning Profile: example.synthetic.app" doesn't support the group.example.synthetic.app.widgets App Group.
`;
const ODD = `
Response: <NSHTTPURLResponse: 0x4> { Status Code: 503, Headers {
Response: <NSHTTPURLResponse: 0x5> { Status Code: 418, Headers {
Response: <NSHTTPURLResponse: 0x6> { Status Code: 200, Headers {
Error Domain=NSURLErrorDomain Code=-1001 "The request timed out." developerservices.example.invalid
`;

const text = (s: string) => report(diagnose([s]));
const noCanary = (out: string) => {
  for (const c of CANARIES) expect(out).not.toContain(c);
};

test("the builds' generic failure: only authentication and missing profiles, said to be generic of Apple", () => {
  const d = diagnose([GENERIC]);
  expect([...d.categories]).toEqual([["authentication-failed", 2], ["no-profiles", 2]]);
  expect(d.statuses.size + d.codes.size).toBe(0);
  noCanary(text(GENERIC));
});

test("a key without cloud-managed certificate access: 403, FORBIDDEN_ERROR and the permission category", () => {
  const d = diagnose([PERMISSION]);
  expect(d.categories.get("cloud-signing-permission")).toBe(2);
  expect([...d.statuses]).toEqual([["403", 2]]);
  expect([...d.codes]).toEqual([["FORBIDDEN_ERROR", 1]]);
  noCanary(text(PERMISSION));
});

test("an App ID without the group: 409, the recognized code, not the unknown one, and group not assigned", () => {
  const d = diagnose([GROUP]);
  expect(d.categories.get("app-group-not-assigned")).toBe(2);
  expect([...d.statuses]).toEqual([["409", 3]]);
  expect([...d.codes]).toEqual([["ENTITY_ERROR.ATTRIBUTE.INVALID", 1]]);
  const out = text(GROUP);
  expect(out).not.toContain("SYNTHETIC_UNKNOWN_CODE");
  noCanary(out);
});

test("server errors fold into 5xx; unrecognized and successful statuses are left out", () => {
  const d = diagnose([ODD]);
  expect([...d.statuses]).toEqual([["5xx", 1]]);
  expect(d.categories.get("network")).toBe(1);
  noCanary(text(ODD));
});

test("nothing recognized says so, and the report holds only fixed words and counts", () => {
  expect(text("something else entirely ZZ9TEAM000")).toBe(
    "Export diagnosis (fixed categories from Xcode's distribution logs; nothing they contain is shown):\n" +
      "  categories: none\n  HTTP statuses: none\n  App Store Connect error codes: none\n" +
      "  (no recognized signal: Apple's answer was generic)\n",
  );
  const all = text(GENERIC + PERMISSION + GROUP + ODD);
  for (const line of all.split("\n").slice(1, 4)) expect(line).toMatch(/^ {2}[A-Za-z ]+: (none|[A-Za-z0-9_.-]+×\d+(, [A-Za-z0-9_.-]+×\d+)*)$/);
  noCanary(all);
});

test("the bundle is the last one export.log announces", () => {
  expect(announcedBundle(`x\n${BUNDLE_LINE("/a/One.xcdistributionlogs")}\n${BUNDLE_LINE("/b/Two.xcdistributionlogs")}\n`)).toBe("/b/Two.xcdistributionlogs");
  expect(announcedBundle(GENERIC)).toBeNull();
  expect(announcedBundle(`Created bundle at path "/a/not-logs.xcarchive".`)).toBeNull();
});

// the script as the workflow runs it, on a synthetic bundle in a throwaway folder
const scratch = mkdtempSync(join(tmpdir(), "export-diagnosis-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const run = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "export-diagnosis.ts"), ...args], { cwd: scratch });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

test("run on a failed export: reads the announced bundle, prints categories only, exits 0", () => {
  const bundle = join(scratch, "var/folders/zz/synthetic/Synthetic_2026-12-15.xcdistributionlogs");
  mkdirSync(join(bundle, "nested"), { recursive: true });
  writeFileSync(join(bundle, "IDEDistribution.standard.log"), GENERIC);
  writeFileSync(join(bundle, "nested", "IDEDistribution.verbose.log"), PERMISSION + GROUP);
  const log = join(scratch, "export.log");
  writeFileSync(log, `${BUNDLE_LINE(bundle)}\n${GENERIC}** EXPORT FAILED **\n`);
  const r = run(log);
  expect(r.code).toBe(0);
  expect(r.err).toBe("");
  expect(r.out).toContain("categories: app-group-not-assigned×2, authentication-failed×2, cloud-signing-permission×2, no-profiles×2");
  expect(r.out).toContain("HTTP statuses: 403×2, 409×3");
  noCanary(r.out);
  expect(r.out).not.toContain(scratch);
});

test("run without a usable bundle: says which, never fails the step", () => {
  const announcedMissing = join(scratch, "missing.log");
  writeFileSync(announcedMissing, BUNDLE_LINE(join(scratch, "gone/Synthetic_2026-12-15.xcdistributionlogs")));
  const silent = join(scratch, "silent.log");
  writeFileSync(silent, GENERIC);
  for (const [args, why] of [[[announcedMissing], "bundle-unreadable"], [[silent], "no-bundle-announced"], [[join(scratch, "nope.log")], "no-bundle-announced"], [[], "no-bundle-announced"]] as const) {
    const r = run(...args);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toBe(`Export diagnosis: unavailable (${why})\n`);
  }
});
