import { expect, test } from "bun:test";
import { decide, MAX_AGE_DAYS, parseRecord, recordText } from "./testflight";

const FP = "8ac4fa30d1e2b3c4d5e6f708192a3b4c5d6e7f80";
const OTHER = "0123456789abcdef0123456789abcdef01234567";
const now = new Date("2026-12-03T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const record = (fingerprint = FP, builtAt = daysAgo(3)) => recordText({ fingerprint, builtAt, build: "57" });

test("a JS-only change (same fingerprint, recent build): no build", () => {
  const d = decide({ fingerprint: FP, record: record(), force: false, now });
  expect(d.build).toBe(false);
  expect(d.why).toContain("phones get this change from their Tern");
});

test("a native change (new fingerprint): build", () => {
  expect(decide({ fingerprint: OTHER, record: record(), force: false, now })).toEqual({ build: true, why: "the native code changed (8ac4fa30d1e2 → 0123456789ab)" });
});

test("no record, or one that can't be read: build rather than skip", () => {
  for (const r of [null, "", "TestFlight build 57", "fingerprint: \nbuilt: 2026-12-01T00:00:00Z", `fingerprint: ${FP}\nbuilt: yesterday`, `fingerprint: ${FP}`, "garbage\u0000"]) {
    expect(decide({ fingerprint: FP, record: r, force: false, now }).build).toBe(true);
  }
});

test("an old build is replaced before TestFlight expires it", () => {
  expect(decide({ fingerprint: FP, record: record(FP, daysAgo(MAX_AGE_DAYS - 1)), force: false, now }).build).toBe(false);
  const d = decide({ fingerprint: FP, record: record(FP, daysAgo(MAX_AGE_DAYS)), force: false, now });
  expect(d).toEqual({ build: true, why: "the last TestFlight build is 60 days old, and expires at 90" });
});

test("the manual switch forces one", () => {
  expect(decide({ fingerprint: FP, record: record(), force: true, now }).build).toBe(true);
});

test("the same inputs always decide the same way", () => {
  const a = decide({ fingerprint: FP, record: record(), force: false, now });
  for (let i = 0; i < 5; i++) expect(decide({ fingerprint: FP, record: record(), force: false, now })).toEqual(a);
});

test("a fingerprint that isn't one (the step computing it failed) stops the run instead of deciding", () => {
  expect(() => decide({ fingerprint: "", record: record(), force: false, now })).toThrow();
  expect(() => decide({ fingerprint: "undefined", record: record(), force: false, now })).toThrow();
});

test("the record reads back as written", () => {
  const text = record(FP, daysAgo(10));
  expect(text).toBe(`TestFlight build 57\n\nfingerprint: ${FP}\nbuilt: 2026-11-23T12:00:00.000Z\n`);
  expect(parseRecord(text)).toEqual({ fingerprint: FP, builtAt: daysAgo(10), build: "57" });
});
