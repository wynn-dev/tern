import { expect, test } from "bun:test";
import { GlobalWindow } from "happy-dom";
import { addRecipients, cleanPaste, formatRecipient, initialBody, linkHref, recipients, removeRecipient, signatureHtml, suggest, textToEditor } from "../src/web/lib/compose";
import { composedText } from "../src/server/mime";

const c = (name: string, email: string, score = 1) => ({ name, email, score });

test("a list splits into chips, each valid or not", () => {
  const rs = recipients(`"Raman, Priya" <priya@x.io>, bob@y.com; not an address`);
  expect(rs.map((r) => [r.name, r.email, r.valid])).toEqual([
    ["Raman, Priya", "priya@x.io", true],
    ["", "bob@y.com", true],
    ["", "not an address", false],
  ]);
  expect(recipients("")).toEqual([]);
});

test("adding keeps each address once and quotes names that would split the list", () => {
  expect(formatRecipient({ name: "Raman, Priya", email: "priya@x.io" })).toBe(`"Raman, Priya" <priya@x.io>`);
  expect(formatRecipient({ name: "priya@x.io", email: "priya@x.io" })).toBe("priya@x.io");
  const list = addRecipients("Priya <priya@x.io>", [{ name: "Priya R", email: "priya@x.io" }, "bob@y.com, typo@"]);
  expect(list).toBe("Priya <priya@x.io>, bob@y.com, typo@");
  expect(recipients(addRecipients("", [{ name: "Raman, Priya", email: "priya@x.io" }]))).toHaveLength(1);
  expect(removeRecipient(list, 1)).toBe("Priya <priya@x.io>, typo@");
});

test("suggestions: starts-with beats contains, every word counts, and who you write to more wins ties", () => {
  const people = [c("Priya Raman", "priya@raman.co", 2), c("Sapriya Lal", "s.lal@x.io", 50), c("Priya Patel", "pp@x.io", 9), c("Bob Ray", "bob@ray.dev", 1)];
  expect(suggest(people, "pri", new Set()).map((p) => p.email)).toEqual(["pp@x.io", "priya@raman.co", "s.lal@x.io"]);
  expect(suggest(people, "priya ram", new Set()).map((p) => p.email)).toEqual(["priya@raman.co"]);
  expect(suggest(people, "ray", new Set()).map((p) => p.email)).toEqual(["bob@ray.dev"]);
  // already on the message: not offered again
  expect(suggest(people, "pri", new Set(["pp@x.io"])).map((p) => p.email)).not.toContain("pp@x.io");
  expect(suggest(people, "  ", new Set())).toEqual([]);
});

test("the body opens with a line to write on and the signature under a blank one", () => {
  expect(initialBody("", "")).toBe("<div><br></div>");
  expect(initialBody("Hi,\n\nSure <3", "Priya\nRaman & Co")).toBe(
    `<div>Hi,</div><div><br></div><div>Sure &lt;3</div><div><br></div><div data-signature="">Priya<br>Raman &amp; Co</div>`,
  );
  expect(signatureHtml("  ")).toBe("");
  // and it reads back as the same text the server sends
  expect(composedText(textToEditor("one\n\ntwo"))).toBe("one\n\ntwo");
});

test("pasted HTML keeps bold, italic, links and lists, and drops the rest", () => {
  const doc = new GlobalWindow().document as unknown as Document;
  const html = `<style>p{color:red}</style><p style="font:20px Comic Sans">Hi <b class="x">there</b> <span>friend</span></p>
    <ul><li><a href="https://x.io" onclick="evil()">link</a></li><li><a href="javascript:alert(1)">bad</a></li></ul><img src="x.png"><h1>Title</h1>`;
  expect(cleanPaste(html, doc)).toBe(`<div>Hi <b>there</b> friend</div>\n    <ul><li><a href="https://x.io">link</a></li><li><a>bad</a></li></ul><div>Title</div>`);
});

test("paragraphs (a draft written elsewhere, a page) keep the blank line between them", () => {
  const doc = new GlobalWindow().document as unknown as Document;
  expect(cleanPaste(`<div><p style="margin:0 0 1em">Hi Dana,</p><p>One<br>Two</p></div>`, doc)).toBe("<div><div>Hi Dana,</div><div><br></div><div>One<br>Two</div></div>");
});

test("a typed link gets its scheme", () => {
  expect(linkHref("tern.app/docs")).toBe("https://tern.app/docs");
  expect(linkHref("priya@x.io")).toBe("mailto:priya@x.io");
  expect(linkHref("http://a.b")).toBe("http://a.b");
  expect(linkHref(" ")).toBe("");
});
