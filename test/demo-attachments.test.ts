// The demo's attachments are real files a phone can open: a zip that unzips, photos that tell apart.
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoAttachment } from "../src/server/demo-mail";

async function bytes(body: unknown): Promise<Buffer> {
  return Buffer.from(await new Response(body as BodyInit).arrayBuffer());
}

test("the demo's zip is a real archive of floor plans", async () => {
  const file = demoAttachment("Floor plans.zip", "application/zip");
  expect(file?.type).toBe("application/zip");
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "zip-"));
  writeFileSync(join(dir, "plans.zip"), await bytes(file!.body));
  // the system's own unzip checks every entry's CRC and length
  const check = Bun.spawnSync(["unzip", "-t", join(dir, "plans.zip")]);
  expect(check.stdout.toString()).toContain("No errors detected");
  const list = Bun.spawnSync(["unzip", "-Z1", join(dir, "plans.zip")]).stdout.toString().trim().split("\n");
  expect(list).toEqual(["Floor plans/Ground floor.pdf", "Floor plans/First floor.pdf", "Floor plans/River terrace.pdf"]);
  const one = Bun.spawnSync(["unzip", "-p", join(dir, "plans.zip"), "Floor plans/First floor.pdf"]).stdout.toString();
  expect(one.startsWith("%PDF-1.4")).toBe(true);
});

test("a mail's demo photos are each their own picture", async () => {
  const a = await bytes(demoAttachment("Torel Lobby.jpg", "image/jpeg")!.body);
  const b = await bytes(demoAttachment("Torel Garden.jpg", "image/jpeg")!.body);
  expect([...a.subarray(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
  expect(a.equals(b)).toBe(false);
  // and the same name is the same picture each time
  expect(a.equals(await bytes(demoAttachment("Torel Lobby.jpg", "image/jpeg")!.body))).toBe(true);
});

test("the eight photos of the venue mail are eight different pictures", async () => {
  const all = await Promise.all(Array.from({ length: 8 }, async (_, i) => (await bytes(demoAttachment(`Torel ${i}.jpg`, "image/jpeg", `p${i}`)!.body)).toString("base64")));
  expect(new Set(all).size).toBe(8);
});
