#!/usr/bin/env bun
/**
 * Whether the iOS workflow builds and uploads to TestFlight: only when the app's native code changed since the last
 * build. JavaScript-only changes reach phones as over-the-air updates from their paired Tern instead (see
 * src/server/updates-phone.ts), so they need no build.
 *
 *   bun scripts/testflight.ts decide <fingerprint>             print build=true|false and why=…, for $GITHUB_OUTPUT
 *   bun scripts/testflight.ts record <fingerprint> <build-number>  print the record of a build, for the tag's message
 *
 * The last build's fingerprint (expo-updates' runtime version: a hash of everything native) is kept in the message
 * of the `testflight` tag, which the workflow moves after each upload TestFlight has processed. A build runs when:
 *  - there's no record, or it can't be read (a build too many is harmless; a build missed strands phones),
 *  - the fingerprint differs from the record's,
 *  - the last build is 60 days old or more: TestFlight builds expire after 90 (the daily scheduled run catches it),
 *  - or someone forced one (FORCE=true, the manual run's switch).
 * Nothing else: the decision depends only on these, so the same inputs always decide the same way.
 */

/** TestFlight builds expire after 90 days; a new one comes well before. */
export const MAX_AGE_DAYS = 60;

export type Record = { fingerprint: string; builtAt: Date; build: string | null };

/** The tag message for a build: plain lines a person can read with `git show testflight`. */
export const recordText = (r: { fingerprint: string; builtAt: Date; build: string }) =>
  `TestFlight build ${r.build}\n\nfingerprint: ${r.fingerprint}\nbuilt: ${r.builtAt.toISOString()}\n`;

/** The record in a tag message, or null if it's missing or can't be read. */
export function parseRecord(text: string | null | undefined): Record | null {
  if (!text) return null;
  const fingerprint = /^fingerprint: ([0-9a-f]{8,})\s*$/m.exec(text)?.[1];
  const built = /^built: (\S+)\s*$/m.exec(text)?.[1];
  const builtAt = built ? new Date(built) : null;
  if (!fingerprint || !builtAt || Number.isNaN(builtAt.getTime())) return null;
  return { fingerprint, builtAt, build: /^TestFlight build (\S+)/m.exec(text)?.[1] ?? null };
}

export function decide(o: { fingerprint: string; record: string | null; force: boolean; now: Date }): { build: boolean; why: string } {
  if (!/^[0-9a-f]{8,}$/.test(o.fingerprint)) throw new Error(`"${o.fingerprint}" isn't a fingerprint`);
  if (o.force) return { build: true, why: "a build was asked for" };
  const last = parseRecord(o.record);
  if (!last) return { build: true, why: "there's no readable record of the last TestFlight build" };
  if (last.fingerprint !== o.fingerprint) return { build: true, why: `the native code changed (${last.fingerprint.slice(0, 12)} → ${o.fingerprint.slice(0, 12)})` };
  const days = Math.floor((o.now.getTime() - last.builtAt.getTime()) / 86_400_000);
  if (days >= MAX_AGE_DAYS) return { build: true, why: `the last TestFlight build is ${days} days old, and expires at 90` };
  return { build: false, why: `the native code is the same as TestFlight build ${last.build ?? "?"}'s, from ${days} days ago: phones get this change from their Tern` };
}

/** The `testflight` tag's message from origin, or null when there's none or it can't be fetched. */
function storedRecord(): string | null {
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (!git("fetch", "--quiet", "--force", "origin", "refs/tags/testflight:refs/tags/testflight").success) return null;
  const r = git("tag", "--list", "--format=%(contents)", "testflight");
  return r.success ? r.stdout.toString() : null;
}

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "decide" && args[0]) {
    const d = decide({ fingerprint: args[0], record: storedRecord(), force: process.env.FORCE === "true", now: new Date() });
    console.log(`build=${d.build}\nwhy=${d.why}`);
  } else if (cmd === "record" && args[0] && args[1]) {
    process.stdout.write(recordText({ fingerprint: args[0], build: args[1], builtAt: new Date() }));
  } else {
    console.error("usage: bun scripts/testflight.ts decide <fingerprint> | record <fingerprint> <build-number>");
    process.exit(2);
  }
}
