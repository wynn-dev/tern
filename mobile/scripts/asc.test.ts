import { expect, test } from "bun:test";
import { ascToken, nextBuildNumber } from "./asc";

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
