import { expect, test } from "bun:test";
import { externalPage } from "./data";
import { clearExports, shareExport, type ExportIO } from "./export";

test("only leave for secure bank pages without embedded credentials", () => {
  const address = "https://bank.example:8443/authorize?state=1";
  expect(externalPage(address)?.href).toBe(address);
  for (const url of ["http://bank.example/", "https://u:p@bank.example/", "https://localhost/", "javascript:alert(1)", 7]) expect(externalPage(url)).toBeNull();
});

function fakeIO(share: () => Promise<unknown> = async () => {}) {
  const log: string[] = [];
  let present = false;
  const io: ExportIO = {
    folder: () => ({ get exists() { return present; }, delete() { present = false; log.push("delete"); }, create() { present = true; log.push("create"); } }),
    file: name => ({ uri: `file:///cache/money-export/${name}`, exists: present, delete() {}, async write(bytes) { log.push(`write ${name} ${bytes.length}`); } }),
    share: async uri => { log.push(`share ${uri}`); return share(); },
    say: text => log.push(`say ${text}`),
    fail: text => log.push(`fail ${text}`),
  };
  return { io, log, present: () => present };
}

test("an export lives in the app's cache only while the share sheet is open, shared or not", async () => {
  for (const outcome of [async () => {}, async () => { throw new Error("dismissed"); }]) {
    const { io, log, present } = fakeIO(outcome);
    await shareExport(async () => new Uint8Array([1, 2, 3]), "database", new AbortController().signal, io);
    expect(log.some(l => /^write money-\d{4}-\d{2}-\d{2}\.db 3$/.test(l))).toBe(true);
    expect(log.findIndex(l => l.startsWith("share"))).toBeLessThan(log.lastIndexOf("delete"));
    expect(present()).toBe(false);
  }
  const failed = fakeIO();
  await shareExport(async () => { throw new Error("403"); }, "transactions", new AbortController().signal, failed.io);
  expect(failed.log.some(l => l.startsWith("fail"))).toBe(true);
  expect(failed.log.some(l => l.startsWith("share") || l.startsWith("write"))).toBe(false);
  const closed = fakeIO();
  const ctl = new AbortController();
  await shareExport(async () => { ctl.abort(); return new Uint8Array(1); }, "transactions", ctl.signal, closed.io);
  expect(closed.log.some(l => l.startsWith("share") || l.startsWith("fail"))).toBe(false);
  const left = fakeIO();
  left.io.folder().create({ intermediates: true, idempotent: true });
  clearExports(left.io);
  expect(left.present()).toBe(false);
});

test("a suspension during the temporary write cancels sharing and removes the export", async () => {
  const { io, log, present } = fakeIO();
  await shareExport(async () => new Uint8Array(1), "database", new AbortController().signal, io,
    () => !log.some(event => event.startsWith("write")));
  expect(log.some(event => event.startsWith("write"))).toBe(true);
  expect(log.some(event => event.startsWith("share"))).toBe(false);
  expect(present()).toBe(false);
});
