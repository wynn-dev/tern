import { expect, test } from "bun:test";
import { APP_API, compatibility, compatMessage, updatesOverride } from "./compat";

const me = { runtimeVersion: "rt1", updateId: "u1" };

test("same API: nothing to say", () => {
  expect(compatibility({ api: APP_API, update: { id: "u2", runtimeVersion: "rt1" } }, me)).toEqual({ kind: "ok" });
  expect(compatMessage({ kind: "ok" })).toBeNull();
});

test("Tern unreachable: nothing to say here (the app says it's offline elsewhere)", () => {
  expect(compatibility(null, me)).toEqual({ kind: "ok" });
});

test("a Tern from before /api/app (its web page answers, no api): the computer needs updating", () => {
  expect(compatibility({}, me)).toEqual({ kind: "server-older" });
  expect(compatibility({ api: "1" }, me)).toEqual({ kind: "server-older" });
  expect(compatMessage({ kind: "server-older" })?.title).toBe("Update Tern on your computer");
});

test("an older API on the computer: the computer needs updating", () => {
  expect(compatibility({ api: APP_API - 1, update: null }, me)).toEqual({ kind: "server-older" });
});

test("a newer API, with an update this phone can run: a restart brings it", () => {
  const c = compatibility({ api: APP_API + 1, update: { id: "u2", runtimeVersion: "rt1" } }, me);
  expect(c).toEqual({ kind: "app-older", restart: true });
  expect(compatMessage(c)?.body).toContain("open it again");
});

test("a newer API whose code needs other native code: only a new build helps", () => {
  const c = compatibility({ api: APP_API + 1, update: { id: "u2", runtimeVersion: "rt2" } }, me);
  expect(c).toEqual({ kind: "app-older", restart: false });
  expect(compatMessage(c)?.body).toContain("TestFlight");
  expect(compatibility({ api: APP_API + 1, update: null }, me)).toEqual({ kind: "app-older", restart: false });
  // already running Tern's update, and still older: a restart won't help
  expect(compatibility({ api: APP_API + 1, update: { id: "u1", runtimeVersion: "rt1" } }, me)).toEqual({ kind: "app-older", restart: false });
});

test("updates come from the paired Tern, with the phone's token; unpaired, from nowhere", () => {
  expect(updatesOverride({ server: "http://mac.tail.ts.net:7420", token: "tok", deviceId: "d" })).toEqual({
    updateUrl: "http://mac.tail.ts.net:7420/api/app/update",
    requestHeaders: { Authorization: "Bearer tok" },
  });
  expect(updatesOverride({ server: "http://127.0.0.1:7420", token: null, deviceId: null })).toEqual({ updateUrl: "http://127.0.0.1:7420/api/app/update", requestHeaders: {} });
  expect(updatesOverride(null)).toBeNull();
});
