import { expect, test } from "bun:test";
import config from "./app.config";

// Paired phones reach Tern by a Tailscale name or 100.x address over plain http. iOS ignores NSAllowsArbitraryLoads
// whenever NSAllowsLocalNetworking (or the media/web-content variants) sits beside it, and then blocks those with -1022.
test("plain http reaches any address, Tailscale's included", () => {
  const ats = config.ios?.infoPlist?.NSAppTransportSecurity as Record<string, unknown>;
  expect(ats).toEqual({ NSAllowsArbitraryLoads: true });
});
