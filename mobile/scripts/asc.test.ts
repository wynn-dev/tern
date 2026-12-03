import { expect, test } from "bun:test";
import { ascToken, nextBuildNumber, p8Pem } from "./asc";

test("the App Store Connect token is an ES256 JWT that verifies with the key", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  const p8 = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  const jwt = await ascToken("KEY123", "issuer-uuid", p8, 1_700_000_000);
  const [h, p, s] = jwt.split(".");
  expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123", typ: "JWT" });
  expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iss: "issuer-uuid", iat: 1_700_000_000, exp: 1_700_001_200, aud: "appstoreconnect-v1" });
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${p}`));
  expect(ok).toBe(true);
});

test("the build number rises above every upload and the run number", () => {
  expect(nextBuildNumber([], 7)).toBe(7);
  expect(nextBuildNumber(["3", "12", "9"], 7)).toBe(13);
  expect(nextBuildNumber(["1.0.5", "x"], 2)).toBe(2);
});

test("the key is rebuilt as strict PEM however the secret was pasted", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  const lines = der.match(/.{1,64}/g)!;
  const pem = `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
  const pasted = [
    pem,
    pem.replace(/\n/g, "\r\n"),
    pem.replace(/\n/g, " ").trim(), // one line, as a secret form flattens it
    pem.replace(/\n/g, "\\n"), // literal \n
    der, // the body alone
    `  ${pem}\n\n`,
  ];
  for (const p of pasted) expect(p8Pem(p)).toBe(pem);
  // and xcodebuild's CryptoKit is as strict as openssl about the result
  const file = `${process.env.TMPDIR ?? "/tmp"}/asc-test-${process.pid}.p8`;
  await Bun.write(file, p8Pem(pasted[2]));
  expect(Bun.spawnSync(["openssl", "pkey", "-in", file, "-noout"]).exitCode).toBe(0);
  await Bun.file(file).delete();
  expect(() => p8Pem("")).toThrow("isn't a .p8 key");
  expect(() => p8Pem("not a key at all!")).toThrow("isn't a .p8 key");
});
