import { describe, expect, test } from "bun:test";
import { cleanCode, isLoopback, offerFromPath, offersServer, parseOffer, routePairLink, serverUrl } from "./pairing";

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
