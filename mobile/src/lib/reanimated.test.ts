import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// On iOS Reanimated ignores a worklet hook's dependency list and warns in every debug build ("Dependencies should only
// be used on the web"): it rebuilds the worklet whenever what it closes over changes. The app passes none.
const HOOKS: Record<string, number> = { useAnimatedStyle: 1, useAnimatedProps: 1, useDerivedValue: 1, useAnimatedScrollHandler: 1, useAnimatedReaction: 2 };

/** The top-level arguments of the call whose "(" is at `open`, counted by their commas. */
function argsAt(src: string, open: number): number {
  let depth = 0;
  let args = 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") i = src.indexOf("\n", i) >>> 0;
    else if (c === "/" && src[i + 1] === "*") i = (src.indexOf("*/", i) >>> 0) + 1;
    else if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (--depth === 0) return args;
    } else if (c === "," && depth === 1 && !/^\s*\)/.test(src.slice(i + 1))) args++;
  }
  return args;
}

/** Each worklet hook called with more arguments than its worklets, as "file:hook". */
export function withDeps(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\b(useAnimatedStyle|useAnimatedProps|useDerivedValue|useAnimatedScrollHandler|useAnimatedReaction)\(/g)) {
    if (argsAt(src, m.index! + m[0].length - 1) > HOOKS[m[1]]) out.push(`${file}:${m[1]}`);
  }
  return out;
}

test("it tells a dependency list from a worklet's own commas", () => {
  expect(withDeps("a", "useAnimatedStyle(() => ({ a: f(x, y) }), [x]);")).toEqual(["a:useAnimatedStyle"]);
  expect(withDeps("a", "useAnimatedStyle(() => ({ a: f(x, y), b: 'p,q' }));")).toEqual([]);
  expect(withDeps("a", "useAnimatedScrollHandler({ onScroll: (e) => {} }, [colW],\n);")).toEqual(["a:useAnimatedScrollHandler"]);
  expect(withDeps("a", "useAnimatedReaction(() => v.value, (now, was) => {},\n);")).toEqual([]);
  expect(withDeps("a", "useAnimatedScrollHandler({\n  // a day's edge, or two\n  onScroll: (e) => {},\n});")).toEqual([]);
});

test("no worklet hook in the app passes a dependency list", () => {
  const src = join(import.meta.dir, "..");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) && !f.includes(".test.") ? [join(d, f)] : []));
  expect(walk(src).flatMap((f) => withDeps(f.slice(src.length + 1), readFileSync(f, "utf8")))).toEqual([]);
});
