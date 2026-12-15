// What the app's fingerprint (its runtime version, src/lib/updates.ts) hashes besides what Expo finds by itself.
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // the build carries the update certificate (Expo.plist): a new one must ship in a TestFlight build, or the phones
  // would refuse every update signed with the new key
  extraSources: [
    { type: "file", filePath: "updates/certificate.pem", reasons: ["updatesCodeSigningCertificate"] },
    { type: "dir", filePath: "widgets", reasons: ["widgetExtension"] },
  ],
};
