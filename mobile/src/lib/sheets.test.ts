import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const app = (f: string) => readFileSync(join(import.meta.dir, "..", "app", f), "utf8");

// Folded, the Duo's rail runs down the right edge over a modal sheet: a sheet's grouped form that doesn't pad itself by
// the safe area's sides runs under it (New Event's All-day switch sat behind the ✓ button). Each one that scrolls a
// grouped page pads by the insets, as Settings and Compose do.
test("the modal sheets' pages stop short of the Duo's rail", () => {
  for (const f of ["new-event.tsx", "calendars.tsx", "settings.tsx", "compose.tsx"]) {
    const src = app(f);
    expect(src, f).toContain("useSafeAreaInsets()");
    expect(src, f).toMatch(/paddingRight: (16 \+ )?right/);
  }
});
