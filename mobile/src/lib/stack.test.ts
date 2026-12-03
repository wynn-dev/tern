import { describe, expect, test } from "bun:test";
import { covered, withoutRoute, withRouteAbove } from "./stack";

const r = (name: string, key = name) => ({ key, name });

describe("fold/unfold stack edits", () => {
  test("unfolding while composing removes the thread and keeps the sheet", () => {
    const s = { routes: [r("index"), r("thread/[account]/[thread]", "t1"), r("compose")], index: 2, stale: false as const };
    const out = withoutRoute(s, "t1");
    expect(out.routes.map((x) => x.name)).toEqual(["index", "compose"]);
    expect(out.index).toBe(1);
    expect(out.stale).toBe(false);
  });

  test("unfolding with only the thread pushed leaves the list", () => {
    const out = withoutRoute({ routes: [r("index"), r("thread", "t1")], index: 1 }, "t1");
    expect(out).toEqual({ routes: [r("index")], index: 0 });
  });

  test("a route that's already gone leaves the state as it is", () => {
    const s = { routes: [r("index")], index: 0 };
    expect(withoutRoute(s, "nope")).toBe(s);
  });

  test("folding while composing puts the thread under the sheet", () => {
    const s = { routes: [r("index"), r("compose")], index: 1 };
    const out = withRouteAbove(s, "index", r("thread", "t2"));
    expect(out.routes.map((x) => x.key)).toEqual(["index", "t2", "compose"]);
    expect(out.index).toBe(2);
  });

  test("covered says whether something is above a route", () => {
    expect(covered({ routes: [r("index"), r("compose")], index: 1 }, "index")).toBe(true);
    expect(covered({ routes: [r("index")], index: 0 }, "index")).toBe(false);
  });
});
