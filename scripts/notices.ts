import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const read = (file: string) => readFileSync(file, "utf8").trim();

export async function notices(client: string[]) {
  const server = await Bun.build({ entrypoints: [join(root, "src/cli/main.ts")], target: "bun", metafile: true, external: ["*/assets.gen"] });
  const packages = new Set([
    "@fontsource-variable/geist", "@fontsource-variable/geist-mono", "@fontsource-variable/source-serif-4",
    "tailwindcss", "tw-animate-css", "shadcn",
  ].map((name) => join(root, "node_modules", name)));
  for (const id of [...client, ...Object.keys(server.metafile!.inputs)]) {
    const path = resolve(id).match(/^.*\/node_modules\/(?:@[^/]+\/)?[^/?]+/)?.[0];
    if (path) packages.add(path);
  }
  const sections = [`Money incorporates Florin 0.5.7\n\n${read(join(root, "money/LICENSE"))}`];
  for (const path of [...packages].sort()) {
    const pkg = JSON.parse(read(join(path, "package.json")));
    const files = readdirSync(path).filter((file) => /^(license|licence|copying|notice)\b/i.test(file)).sort();
    const terms = files.map((name) => read(join(path, name)));
    if (pkg.name === "drizzle-orm" && pkg.license === "Apache-2.0") terms.push(read(join(import.meta.dir, "drizzle-LICENSE.txt")));
    if (pkg.name === "react-remove-scroll-bar" && !terms.length) terms.push(read(join(import.meta.dir, "react-remove-scroll-bar-LICENSE.txt")));
    if (pkg.name === "@fontsource-variable/source-serif-4") terms.unshift("Copyright 2014 The Source Serif 4 Project Authors (https://github.com/adobe-fonts/source-serif)");
    if (!terms.length) throw new Error(`Missing license for ${pkg.name}`);
    sections.push(`${pkg.name} ${pkg.version}\n\n${terms.join("\n\n")}`);
  }
  return sections.join("\n\n---\n\n") + "\n";
}
