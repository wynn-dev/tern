import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const app = (f: string) => readFileSync(join(import.meta.dir, "..", "app", f), "utf8");

// Folded, the Duo's rail runs down the right edge over a modal sheet: a sheet's grouped form that doesn't pad itself by
// the safe area's sides runs under it (New Event's All-day switch sat behind the ✓ button). Unfolded, the sheet is a
// card in the middle the rail doesn't reach, and the same padding left a blank band down its right-hand side. Each one
// that scrolls a grouped page pads by the sheet's insets (sheetSides' rule, tested in layout.test.ts), never the
// window's.
test("the modal sheets' pages stop short of the Duo's rail only where it runs over them", () => {
  for (const f of ["new-event.tsx", "calendars.tsx", "settings.tsx", "compose.tsx"]) {
    const src = app(f);
    expect(src, f).toContain("const { left, right } = useSheetInsets();");
    expect(src, f).not.toContain("useSafeAreaInsets()");
    expect(src, f).toMatch(/paddingRight: (16 \+ )?right/);
  }
});
