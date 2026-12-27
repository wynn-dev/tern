import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const component = (f: string) => readFileSync(join(import.meta.dir, "..", "components", f), "utf8");
const styleOf = (src: string, name: string) => src.match(new RegExp(`\\n  ${name}: \\{[^\\n]*`))?.[0] ?? "";

// The attachment viewer's and the full-size mail's bars were 56 pt tall with a 64 × 44 Done button: at the larger
// Dynamic Type sizes "Done" broke in two and the title outgrew the bar. The bars grow with their text, which stops
// growing where UIKit's bars do.
test("a sheet's own bar grows with its text, which stops where UIKit's bars do", () => {
  for (const f of ["Attachments.tsx", "MailBody.tsx"]) {
    const src = component(f);
    expect(styleOf(src, "bar"), f).toContain("minHeight: 56");
    expect(styleOf(src, "bar"), f).not.toMatch(/[{ ]height:/);
    expect(styleOf(src, "barButton"), f).toContain("minWidth: 64");
    expect(styleOf(src, "barButton"), f).not.toMatch(/[{ ](width|height):/);
    expect(src, f).toMatch(/<Text style=\{styles\.done\} numberOfLines=\{1\} maxFontSizeMultiplier=\{BAR_TEXT_MAX\}>Done<\/Text>/);
  }
});

// A swipe button is 66 pt wide: "Archive" at the accessibility sizes broke into "Archiv" and "e".
test("a swipe button's word stays on one line in its button", () => {
  const src = component("ThreadRow.tsx");
  const labels = src.match(/<Text style=\{styles\.actionText\}[^>]*>/g) ?? [];
  // one button draws them all: both sides', the full swipe's as it grows over the rest, and a draft's Delete
  expect(labels.length).toBe(1);
  for (const l of labels) expect(l).toContain("{...ACTION_TEXT}");
  expect(src).toMatch(/ACTION_TEXT = \{[^}]*maxFontSizeMultiplier: 1\.4[^}]*numberOfLines: 1/);
});

// The guests' answer marks were dark mode's own hexes (#30d158 and the like), too pale on the light sheet; and a
// guest's name and the calendar line were held to one line at every size, "Alexandra Whitfield-Mo…" at the largest.
test("the event sheet's answer marks follow light and dark, and its names get more lines at larger sizes", () => {
  const src = readFileSync(join(import.meta.dir, "..", "app", "event.tsx"), "utf8");
  const icons = src.match(/const ANSWER_ICON[\s\S]*?\n\};/)?.[0] ?? "";
  expect(icons).toContain("C.green");
  expect(icons).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  expect(src).toMatch(/<Text style=\{styles\.itemText\} numberOfLines=\{linesAt\(1, fontScale\)\}>\s*\{g\.self \? "You"/);
});

// The calendar's load error sat in a 220 pt box: at the accessibility sizes its title and reason ran out of it and
// under "Try Again".
test("the calendar's load error grows with its words", () => {
  const src = readFileSync(join(import.meta.dir, "..", "app", "(places)", "calendar", "index.tsx"), "utf8");
  expect(src).toContain("<View style={{ minHeight: 220 }}>");
  expect(src).not.toContain("<View style={{ height: 220 }}>");
  // and it scrolls clear of the pills over the calendar's foot, which hid Try Again once it outgrew the room above them
  expect(src).toContain("<ScrollView style={styles.failed} contentContainerStyle={[styles.center, { paddingBottom: bottom + 64 }]}>");
  // and the empty state in it takes its height from its words: with flex: 1 (a basis of 0) the minHeight held it at
  // 220 pt whatever they needed
  const empty = component("EmptyState.tsx");
  expect(empty).toMatch(/center: \{ flexGrow: 1,/);
  expect(empty).not.toMatch(/center: \{ flex: 1,/);
});

// Unfolded, a sheet is a card the status strip doesn't reach: the full-size mail padded itself by the window's insets
// anyway, and its page stopped 84 pt short of the sheet's edge. It takes them only where the sheet fills the screen,
// as the photo viewer does (the rule is sheetSides', tested in layout.test.ts).
test("the full-size mail and the photo viewer keep clear of the strip only when they span the screen", () => {
  for (const f of ["Attachments.tsx", "MailBody.tsx"]) {
    expect(component(f), f).toContain("const { left, right } = useSheetInsets();");
    expect(component(f), f).not.toContain("useSafeAreaInsets()");
  }
});

// Unfolded with nothing open, at the accessibility sizes "No Message Selected" ran out of the reader pane's left side.
test("the empty reader pane wraps its words within the pane", () => {
  const src = readFileSync(join(import.meta.dir, "..", "app", "(places)", "(mail)", "index.tsx"), "utf8");
  expect(src).toMatch(/none: \{[^}]*paddingHorizontal: 24/);
  expect(src).toMatch(/noneText: \{[^}]*textAlign: "center"/);
});
