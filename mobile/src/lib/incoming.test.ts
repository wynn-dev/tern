import { expect, test } from "bun:test";
import { useIncomingPair } from "./incoming";

const offer = (code: string) => ({ urls: ["http://100.64.0.2:7420"], code });

test("a pairing link opened while the app asks about another is let go, and one after it is asked about", () => {
  const s = useIncomingPair.getState;
  s().hold(offer("AAAAAAAA"));
  expect(s().offer?.code).toBe("AAAAAAAA");
  s().drop();
  s().ask(true);
  // the same link opened again while "Switch to Another Tern?" is up
  s().hold(offer("BBBBBBBB"));
  expect(s().offer).toBeNull();
  s().ask(false);
  s().hold(offer("CCCCCCCC"));
  expect(s().offer?.code).toBe("CCCCCCCC");
});
