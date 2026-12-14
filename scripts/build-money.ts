import { createHash } from "node:crypto";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { notices } from "./notices";

const root = resolve(import.meta.dir, "../money");
const result = await build({
  root,
  configFile: false,
  envDir: false,
  publicDir: false,
  resolve: {
    tsconfigPaths: true,
    alias: { "@/lib/platform": resolve(root, "src/embedded/transport.ts") },
  },
  plugins: [tailwindcss(), react()],
  build: {
    write: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    rolldownOptions: {
      input: resolve(root, "src/embedded/main.tsx"),
      output: { format: "iife", codeSplitting: false },
    },
  },
});
if (Array.isArray(result) || !("output" in result)) throw new Error("Expected a single Money build");
const js = result.output.find((file) => file.type === "chunk");
const css = result.output.find((file) => file.type === "asset");
if (!js || !css || !css.fileName.endsWith(".css") || result.output.length !== 2) throw new Error("Unexpected external Money assets");
const script = js.code.replace(/<\/script/gi, "<\\/script");
const hash = createHash("sha256").update(script).digest("base64");
const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'; object-src 'none'`;
const styles = String(css.source).replaceAll("env(safe-area-inset-bottom)", "var(--money-bottom)");
const insets = `
:root { --money-bottom: env(safe-area-inset-bottom, 0px); --money-toast: calc(2rem + var(--money-bottom)); }
@media (any-pointer: coarse) {
  :root { --money-bottom: max(34px, env(safe-area-inset-bottom, 0px)); }
  :is(input, textarea, select, [contenteditable]:not([contenteditable="false"])) { font-size: max(16px, 1em); }
}
@media (max-width: 767px) {
  :root:not(.host-shell) { --money-toast: calc(4.25rem + var(--money-bottom)); }
}
[data-slot="sheet-content"], [data-slot="drawer-content"]:has(#t-notes) { padding-bottom: var(--money-bottom); }
`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${styles}${insets}</style></head><body class="antialiased"><div id="root"></div><script>${script}</script></body></html>`;
const bytes = Buffer.byteLength(html);
if (bytes > 8 * 1024 * 1024 || /<\/style/i.test(styles)) throw new Error("Invalid Money asset");
await Bun.write(resolve(root, "../dist/web/THIRD_PARTY_NOTICES.txt"), await notices(Object.keys(js.modules)));
await Bun.write(resolve(root, "../dist/money/money.html"), html);
console.log(`dist/money/money.html (${bytes} bytes)`);
