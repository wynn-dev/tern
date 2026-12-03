import { expect, test } from "bun:test";
import { hasRemoteContent, isDesigned, mailDocument, sanitize } from "./html";

test("remote content is spotted in images, CSS and background attributes", () => {
  expect(hasRemoteContent('<img src="https://t.example.com/pixel.gif">')).toBe(true);
  expect(hasRemoteContent("<img src=//cdn.example.com/a.png>")).toBe(true);
  expect(hasRemoteContent('<div style="background:url(\'https://x/y.png\')">')).toBe(true);
  expect(hasRemoteContent('<td background="http://x/y.png">')).toBe(true);
  expect(hasRemoteContent('<img src="data:image/png;base64,AAA"> <a href="https://x">link</a>')).toBe(false);
});

test("the page blocks remote loads until asked", () => {
  const blocked = mailDocument('<img src="https://t.example.com/p.gif">', { remote: false, dark: false });
  expect(blocked).toContain("img-src data: cid:;");
  expect(blocked).toContain("script-src 'none'");
  expect(mailDocument("<p>x</p>", { remote: true, dark: false })).toContain("img-src data: cid: https: http:");
});

test("scripts, handlers and javascript: links are stripped", () => {
  const s = sanitize('<p onclick="steal()">hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><iframe src="https://x"></iframe><meta http-equiv="refresh" content="0;url=https://x">');
  expect(s).not.toContain("onclick");
  expect(s).not.toContain("<script");
  expect(s).not.toContain("javascript:");
  expect(s).not.toContain("<iframe");
  expect(s).not.toContain("<meta");
  expect(s).toContain("<p>hi</p>");
});

test("designed mail keeps a light page in dark mode; plain mail goes dark", () => {
  expect(isDesigned('<table width="600" bgcolor="#ffffff"><tr><td>Sale</td></tr></table>')).toBe(true);
  expect(isDesigned("<div>Hi Ada,<br>see you at 3.</div>")).toBe(false);
  expect(mailDocument("<div>Hi</div>", { remote: false, dark: true })).toContain('content="dark"');
  expect(mailDocument('<table bgcolor="#fff"><tr><td>x</td></tr></table>', { remote: false, dark: true })).toContain('content="light"');
});
