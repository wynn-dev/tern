// Switching to another Tern from a pairing link (src/lib/client.ts's switchPairing) ends this pairing as surely as
// signing out does: a composer open at the time must keep what's written on the phone (src/lib/kept.ts), as it does
// when the pairing ends, rather than be left to ask Delete / Save / Cancel against the new Tern.
// It mocks react-native and the native modules for the whole process, so it is not a *.test file.
import { beforeEach, expect, mock, test } from "bun:test";

const disk = new Map<string, string>();
class FakeFile {
  key: string;
  constructor(dir: string, name: string) {
    this.key = `${dir}/${name}`;
  }
  get exists() {
    return disk.has(this.key);
  }
  create() {
    disk.set(this.key, "");
  }
  delete() {
    disk.delete(this.key);
  }
  textSync() {
    return disk.get(this.key) ?? "";
  }
  writeSync(s: string) {
    disk.set(this.key, s);
  }
  async write(s: string) {
    disk.set(this.key, s);
  }
}
mock.module("expo-file-system", () => ({ File: FakeFile, Paths: { document: "doc", cache: "cache" } }));
mock.module("react-native", () => ({
  Alert: { alert: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: 390, height: 800 }) },
}));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, selectionAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 }, ImpactFeedbackStyle: { Light: 0, Medium: 1, Heavy: 2 } }));
mock.module("expo-updates", () => ({ isEnabled: false }));
const logouts: { url: string; init: RequestInit }[] = [];
mock.module("expo/fetch", () => ({ fetch: async (url: string, init: RequestInit) => {
  logouts.push({ url, init });
  return Response.json({ ok: true });
} }));
const keychain = new Map<string, string>();
mock.module("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (k: string) => keychain.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void keychain.set(k, v),
  deleteItemAsync: async (k: string) => void keychain.delete(k),
}));
mock.module("react-native-sse", () => ({ default: class {} }));
globalThis.fetch = (async (url: string) => {
  const body = String(url).endsWith("/api/pair") ? { token: "tok-b", deviceId: "dev-b" } : { ok: true };
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

const { beforeSignOut, signOut, switchPairing } = await import("../src/lib/client");
const { keepOpenDraft, takeKeptDraft } = await import("../src/lib/kept");
const { useSession } = await import("../src/lib/session");
import type { ComposeDraft } from "../src/lib/compose";

const A = "http://tern-a.tailnet.ts.net:7420";
const B = "http://tern-b.tailnet.ts.net:7420";
const written: ComposeDraft = { id: "d1", mode: "reply", from: "acct-a", account: "acct-a", thread: "thread-a", to: "ada@x.dev", cc: "", bcc: "", subject: "Re: Plans", body: "See you at 6" };

// the composer's own keeper (src/app/compose.tsx): what it holds, kept for the server it's paired with when asked
let kept = 0;
const keep = () => {
  const server = useSession.getState().pairing?.server;
  if (!server) return;
  kept++;
  keepOpenDraft(server, written);
};

beforeEach(() => {
  logouts.length = 0;
  disk.clear();
  keychain.clear();
  kept = 0;
  beforeSignOut.clear();
  beforeSignOut.add(keep);
  useSession.setState({ loaded: true, pairing: { server: A, token: "tok-a", deviceId: "dev-a" } });
});

test("signing out keeps the open draft, and pairing again opens it", async () => {
  await signOut();
  expect(kept).toBe(1);
  expect(takeKeptDraft(B)?.body).toBe("See you at 6");
});

test("switching to another Tern from a pairing link keeps the open draft too", async () => {
  const server = await switchPairing({ urls: [B], code: "ABCD2345" }, "Test iPhone");
  expect(server).toBe(B);
  expect(kept).toBe(1);
  // on another Tern it opens again as a new message with what was written
  const d = takeKeptDraft(B);
  expect(d?.body).toBe("See you at 6");
  expect(d?.mode).toBe("new");
  expect(logouts).toHaveLength(1);
  expect(logouts[0]).toMatchObject({ url: `${A}/api/logout`, init: { method: "POST", redirect: "error", credentials: "omit", headers: { authorization: "Bearer tok-a" } } });
});

test("unpairing asks Tern to discard Money even when Money was never opened this launch", async () => {
  await signOut();
  expect(logouts).toHaveLength(1);
  expect(logouts[0].url).toBe(`${A}/api/logout`);
  expect(useSession.getState().pairing).toBeNull();
});

test("the pairing ends, the last Tern's addresses stay, so pairing with it again takes only a code", async () => {
  await useSession.getState().save({ server: A, token: "tok-a", deviceId: "dev-a" }, [A, "http://100.64.1.2:7420"]);
  await signOut("This iPhone was unpaired from Tern on the computer.");
  expect(useSession.getState().pairing).toBeNull();
  expect(useSession.getState().last).toEqual([A, "http://100.64.1.2:7420"]);
  // and across a launch
  useSession.setState({ loaded: false, last: [] });
  await useSession.getState().load();
  expect(useSession.getState()).toMatchObject({ pairing: null, last: [A, "http://100.64.1.2:7420"] });
});

test("switching Tern makes the new one the last", async () => {
  await switchPairing({ urls: [B, "http://100.64.9.9:7420"], code: "ABCD2345" }, "Test iPhone");
  expect(useSession.getState().last).toEqual([B, "http://100.64.9.9:7420"]);
});

test("a pairing made before addresses were kept offers its own address once it ends", async () => {
  keychain.set("tern.pairing", JSON.stringify({ server: A, token: "tok-a", deviceId: "dev-a" }));
  useSession.setState({ loaded: false, last: [] });
  await useSession.getState().load();
  expect(useSession.getState().last).toEqual([A]);
});
