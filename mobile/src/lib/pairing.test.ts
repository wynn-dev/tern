import { describe, expect, test } from "bun:test";
import { cleanCode, isLoopback, lastAddress, offerFor, offerFromPath, offersServer, parseOffer, routePairLink, serverUrl } from "./pairing";

describe("parseOffer", () => {
  test("reads every address in order and the code", () => {
    const o = parseOffer(
      `tern://pair?url=${encodeURIComponent("http://mac.tail1234.ts.net:7420")}&url=${encodeURIComponent("http://100.101.1.2:7420/")}&url=${encodeURIComponent("http://192.168.1.20:7420")}&code=K7PX2M9Q`,
    );
    expect(o).toEqual({ urls: ["http://mac.tail1234.ts.net:7420", "http://100.101.1.2:7420", "http://192.168.1.20:7420"], code: "K7PX2M9Q" });
  });

  test("is forgiving about whitespace and case in what's pasted", () => {
    expect(parseOffer("  TERN://pair?url=https%3A%2F%2Ftern.example.com&code=k7px2m9q \n")).toEqual({ urls: ["https://tern.example.com"], code: "K7PX2M9Q" });
  });

  test("drops repeated and unusable addresses", () => {
    expect(parseOffer("tern://pair?url=http%3A%2F%2Fa%3A1&url=http%3A%2F%2Fa%3A1%2F&url=ftp%3A%2F%2Fx&code=ABCDEFGH")?.urls).toEqual(["http://a:1"]);
  });

  test("refuses anything else", () => {
    expect(parseOffer("https://example.com")).toBeNull();
    expect(parseOffer("tern://pair?code=ABCDEFGH")).toBeNull();
    expect(parseOffer("tern://pair?url=http%3A%2F%2Fa")).toBeNull();
    expect(parseOffer("tern://pair?url=http%3A%2F%2Fa&code=no!")).toBeNull();
  });
});

test("serverUrl adds http:// and trims the trailing slash", () => {
  expect(serverUrl("192.168.1.4:7420/")).toBe("http://192.168.1.4:7420");
  expect(serverUrl("https://tern.example.com/sub/")).toBe("https://tern.example.com/sub");
  expect(serverUrl("")).toBeNull();
  expect(serverUrl("mailto:x@y")).toBeNull();
});

test("cleanCode", () => expect(cleanCode(" k7px-2m9q ")).toBe("K7PX2M9Q"));

test("isLoopback", () => {
  expect(isLoopback("http://localhost:7420")).toBe(true);
  expect(isLoopback("http://127.0.0.1:7420")).toBe(true);
  expect(isLoopback("http://[::1]:7420")).toBe(true);
  expect(isLoopback("http://100.64.0.1:7420")).toBe(false);
});

describe("a pairing link opened from outside the app", () => {
  const link = `tern://pair?url=${encodeURIComponent("http://mac.tail1234.ts.net:7420")}&url=${encodeURIComponent("http://100.101.1.2:7420")}&code=K7PX2M9Q`;
  const offer = { urls: ["http://mac.tail1234.ts.net:7420", "http://100.101.1.2:7420"], code: "K7PX2M9Q" };

  test("is read whole or as the router's path", () => {
    expect(offerFromPath(link)).toEqual(offer);
    expect(offerFromPath(link.replace("tern://", "/"))).toEqual(offer);
    expect(offerFromPath(link.replace("tern://", ""))).toEqual(offer);
    expect(offerFromPath("/thread/a/b")).toBeNull();
    expect(offerFromPath("mailto:a@b.c")).toBeNull();
  });

  test("unpaired, opens the Pair screen", () => {
    expect(routePairLink(link, { initial: false, paired: false })).toEqual({ path: link, hold: null });
  });

  test("paired, stays where you are and is held to ask about switching", () => {
    expect(routePairLink(link, { initial: false, paired: true })).toEqual({ path: null, hold: offer });
  });

  test("at launch, is routed and held both, as the pairing isn't known yet", () => {
    expect(routePairLink(link, { initial: true, paired: false })).toEqual({ path: link, hold: offer });
  });

  test("leaves every other link alone", () => {
    expect(routePairLink("/compose?mailto=a%40b.c", { initial: false, paired: true })).toEqual({ path: "/compose?mailto=a%40b.c", hold: null });
  });

  test("knows the computer it's already paired with by any of its addresses", () => {
    expect(offersServer(offer, "http://100.101.1.2:7420")).toBe(true);
    expect(offersServer(offer, "http://100.101.1.2:7420/")).toBe(true);
    expect(offersServer(offer, "http://other.ts.net:7420")).toBe(false);
  });
});

describe("pairing again with the last Tern", () => {
  const last = ["http://mymac.tailnet.ts.net:7420", "http://100.64.1.2:7420", "http://192.168.1.5:7420"];

  test("the address field starts with the address it was reached at, as you'd type it", () => {
    expect(lastAddress(last)).toBe("mymac.tailnet.ts.net:7420");
    expect(lastAddress(["https://tern.example.com"])).toBe("https://tern.example.com");
    expect(lastAddress([])).toBe("");
  });

  test("a code for one of its addresses tries all of them, that one first", () => {
    expect(offerFor("mymac.tailnet.ts.net:7420", "k7px 2m9q", last)).toEqual({ urls: last, code: "K7PX2M9Q" });
    expect(offerFor("http://192.168.1.5:7420/", "K7PX2M9Q", last)?.urls).toEqual(["http://192.168.1.5:7420", "http://mymac.tailnet.ts.net:7420", "http://100.64.1.2:7420"]);
  });

  test("another address is tried on its own", () => {
    expect(offerFor("other.local:7420", "K7PX2M9Q", last)).toEqual({ urls: ["http://other.local:7420"], code: "K7PX2M9Q" });
  });

  test("no code, or no address, is no offer", () => {
    expect(offerFor("mymac.tailnet.ts.net:7420", " ", last)).toBeNull();
    expect(offerFor("mailto:x@y.z", "K7PX2M9Q", last)).toBeNull();
  });
});
