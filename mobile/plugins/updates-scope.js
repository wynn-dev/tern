// One scope for the app's stored updates, whatever address its Tern has. expo-updates otherwise scopes them by the
// update URL's origin, and a phone that pairs again by another address (its Tailscale name, say) would leave the
// update it has behind.
//
// Config plugins live in this folder, not inline in app.config.ts: the fingerprint hashes the files a config loads
// but not app.config.ts's functions, so an edit to an inline plugin would change the build without a new TestFlight
// build (src/lib/fingerprint.test.ts checks).
const { withExpoPlist } = require("expo/config-plugins");

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = (config) =>
  withExpoPlist(config, (plist) => {
    plist.modResults.EXUpdatesScopeKey = "tern";
    return plist;
  });
