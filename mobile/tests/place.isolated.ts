// iOS may end the app while it's in the background. The next launch opens where you were (lib/launch.ts): the
// mailbox, its account, Unread or All, and the open thread with its messages, so it shows with Tern out of reach too.
// It mocks react-native and the native modules for the whole process, so it is not a *.test file.
import { expect, mock, test } from "bun:test";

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
const appState: ((s: string) => void)[] = [];
mock.module("expo-file-system", () => ({ File: FakeFile, Paths: { document: "doc", cache: "cache" } }));
mock.module("react-native", () => ({
  Alert: { alert: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, f: (s: string) => void) => (appState.push(f), { remove() {} }) },
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: 390, height: 800 }) },
}));
mock.module("expo-haptics", () => ({ notificationAsync: async () => {}, selectionAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 }, ImpactFeedbackStyle: { Light: 0, Medium: 1, Heavy: 2 } }));
mock.module("expo-updates", () => ({ isEnabled: false }));
const SERVER = "http://tern.tailnet.ts.net:7420";
const keychain = new Map<string, string>([["tern.pairing", JSON.stringify({ server: SERVER, token: "tok", deviceId: "dev" })]]);
mock.module("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (k: string) => keychain.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void keychain.set(k, v),
  deleteItemAsync: async (k: string) => void keychain.delete(k),
}));
mock.module("react-native-sse", () => ({ default: class {} }));

const { keepLaunchInbox } = await import("../src/lib/launch");
const { queryClient, signOut } = await import("../src/lib/client");
const { useSession } = await import("../src/lib/session");
const { useUi } = await import("../src/lib/ui");

keepLaunchInbox();
const background = () => appState.forEach((f) => f("background"));
/** iOS ended the app: what was in memory goes, what's on disk stays, and it launches again. */
async function relaunch() {
  queryClient.clear();
  useUi.getState().reset();
  useSession.setState({ loaded: false });
  await useSession.getState().load();
}

const thread = { thread: { account_id: "a", thread_id: "t1", subject: "Plans" }, messages: [{ id: "m1", body: "See you at 6" }] };

test("a launch after iOS ended the app opens where you were, the open thread with its messages", async () => {
  await useSession.getState().load();
  useUi.setState({ view: "starred", account: "a", unreadOnly: false, selected: { account: "a", thread: "t1" }, query: "plans" });
  queryClient.setQueryData(["thread", "a", "t1"], thread);
  background();
  await relaunch();
  expect(useUi.getState()).toMatchObject({ view: "starred", account: "a", unreadOnly: false, selected: { account: "a", thread: "t1" }, query: "" });
  expect(queryClient.getQueryData(["thread", "a", "t1"])).toEqual(thread);
  // kept as old as it is: Tern's answer replaces it as the reader mounts
  expect(queryClient.getQueryState(["thread", "a", "t1"])!.dataUpdatedAt).toBeLessThanOrEqual(Date.now());
});

test("a launch with nothing open opens on the mailbox you were in", async () => {
  useUi.setState({ view: "inbox", account: null, unreadOnly: false, selected: null });
  background();
  await relaunch();
  expect(useUi.getState()).toMatchObject({ view: "inbox", account: null, unreadOnly: false, selected: null });
});

test("unpairing forgets where you were", async () => {
  useUi.setState({ view: "starred", unreadOnly: false });
  background();
  await signOut();
  keychain.set("tern.pairing", JSON.stringify({ server: SERVER, token: "tok2", deviceId: "dev" }));
  await relaunch();
  expect(useUi.getState()).toMatchObject({ view: "inbox", unreadOnly: true, selected: null });
});
