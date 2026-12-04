import { expect, test } from "bun:test";
import { bringsOwnDark, drawingDocument, hasRemoteContent, isDesigned, mailDocument, MEASURE_SCRIPT, pageOf, sanitize, splitQuote, unwrapDocument } from "./html";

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
  // on the dark reader its light page is a card, with room inside it so the mail's edge words don't touch the dark
  expect(mailDocument("<p>x</p>", { remote: false, dark: true, designed: true })).toContain("border-radius:12px;padding:12px;");
  expect(mailDocument("<p>x</p>", { remote: false, dark: false, designed: true })).toContain("padding:8px 0;");
});

test("the height told to the app is the body's, which holds the mail at its zoomed size", () => {
  expect(MEASURE_SCRIPT).toContain("document.body.getBoundingClientRect().height");
  expect(MEASURE_SCRIPT).not.toMatch(/height\*\(parseFloat\(root\.style\.zoom\)/);
});

test("a newsletter zoomed to fit keeps the card's right padding, which WebKit's scrollWidth leaves out", () => {
  expect(MEASURE_SCRIPT).toContain("if(sw>root.clientWidth)sw+=parseFloat(getComputedStyle(root).paddingRight)");
});

test("an SVG attachment is drawn from a data URL in an img, on a page that loads nothing else", () => {
  const page = drawingDocument(btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'));
  expect(page).toContain('<img id="d" alt="" src="data:image/svg+xml;base64,PHN2Zy');
  expect(page).toContain("default-src 'none'; img-src data:;");
  // nothing but base64 gets into the attribute
  expect(drawingDocument('AAAA"><script>alert(1)</script>')).toContain('base64,AAAAscriptalert1/script">');
});

test("a written mail with a coloured table cell stays dark; a page colour or a 600 px layout is designed", () => {
  expect(isDesigned('<p>Numbers:</p><table><tr><td style="background:#DEEAF6">Q1</td></tr></table>')).toBe(false);
  expect(isDesigned('<p>see <span style="background-color:yellow">this</span></p>')).toBe(false);
  expect(isDesigned('<body style="margin:0;background:#f4f4f5"><p>x</p></body>')).toBe(true);
  expect(isDesigned('<table width="100%" bgcolor="#efe9df"><tr><td>x</td></tr></table>')).toBe(true);
  expect(isDesigned('<table width="100%"><tr><td>x</td></tr></table>')).toBe(false);
});

test("dark written mail is marked for the script to lift its dark colours; the body follows Dynamic Type", () => {
  const doc = mailDocument('<p style="color:#1F1F1F">Hi</p>', { remote: false, dark: true, scale: 1.5 });
  expect(doc).toContain("data-dark");
  expect(doc).toContain("font:24px/1.45");
  expect(mailDocument("<p>Hi</p>", { remote: false, dark: false })).not.toContain("data-dark");
  // showing a reply's quote doesn't flip a designed mail's page
  expect(mailDocument("<p>Hi</p>", { remote: false, dark: true, designed: true })).toContain("data-designed");
});

const gmail = (body: string, quoted: string) =>
  `<div dir="ltr">${body}</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Dec 1, 2026 at 9:41 AM Ada &lt;ada@x.dev&gt; wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex">${quoted}</blockquote></div>`;

test("a reply's quoted history folds away, as each client marks it", () => {
  expect(splitQuote(gmail("Sounds good!", "<div>Lunch?</div>"))).toEqual({ body: '<div dir="ltr">Sounds good!</div>', quote: true });
  const apple = '<div>See you there.</div><div><br><blockquote type="cite">On 1 Dec 2026, at 09:41, Ada wrote:<br><div>Lunch?</div></blockquote></div>';
  expect(splitQuote(apple)).toEqual({ body: "<div>See you there.</div><div>", quote: true });
  const outlook = '<p class="MsoNormal">Attached.</p><div id="appendonsend"></div><hr><div id="divRplyFwdMsg"><b>From:</b> Sam</div><p>Could you send it?</p>';
  expect(splitQuote(outlook)).toEqual({ body: '<p class="MsoNormal">Attached.</p>', quote: true });
});

test("nothing folds when it isn't history: no reply above it, a forward, or answers written between the quotes", () => {
  const onlyQuote = '<div class="gmail_quote"><blockquote class="gmail_quote">Lunch?</blockquote></div>';
  expect(splitQuote(onlyQuote).quote).toBe(false);
  const forward = '<div dir="ltr">FYI</div><div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: Ada</div><div>The plan</div></div>';
  expect(splitQuote(forward).quote).toBe(false);
  const inline = '<div>Answers below</div><blockquote type="cite">1. Lunch?</blockquote><div>Yes</div><blockquote type="cite">2. Where?</blockquote><div>Porto</div>';
  expect(splitQuote(inline).quote).toBe(false);
  expect(splitQuote("<p>No quote at all</p>")).toEqual({ body: "<p>No quote at all</p>", quote: false });
});

test("a mail's own <body> becomes a box in the card, so its page colour can't paint the WebView out to its square corners", () => {
  const u = unwrapDocument('<!doctype html><html><head><style>body{margin:0} .body{x:1} tbody td{y:2} @media (max-width:600px){ body .c{z:3} }</style></head><body bgcolor="#f2f4f7" style="margin:0;padding:0" text="#333" id="x" class="mail"><p>Hi</p></body></html>');
  expect(u.page).toBe("#f2f4f7");
  expect(u.html).not.toMatch(/<\/?(html|head|body)\b/i);
  expect(u.html).toContain('<div id="tern-body" class="mail" style="background-color:#f2f4f7;margin:0;padding:0;color:#333;"><p>Hi</p></div>');
  // the stylesheet's body rules follow it; a .body class and tbody are left alone
  expect(u.html).toContain("#tern-body{margin:0} .body{x:1} tbody td{y:2} @media (max-width:600px){ #tern-body .c{z:3} }");
  // a page colour in the body's style; nothing that isn't a colour gets into the page
  expect(unwrapDocument('<body style="background: #000000"><p>x</p></body>').page).toBe("#000000");
  expect(unwrapDocument('<body bgcolor="red;}</style><script>">x</body>').page).toBeUndefined();
  expect(unwrapDocument("<p>no body</p>")).toEqual({ html: '<div id="tern-body"><p>no body</p></div>' });

  // the card takes the mail's page colour, and the reader's page stays clear whatever the mail's stylesheet says
  const doc = mailDocument('<body bgcolor="#f2f4f7"><table width="600"><tr><td>x</td></tr></table></body>', { remote: false, dark: true });
  expect(doc).toContain("#tern-mail{padding:0;background:#f2f4f7;border-radius:12px;");
  expect(doc).toContain("html,body{margin:0;padding:0;background:transparent!important;");
  // or the colour of the box wrapping the whole mail, a newsletter's outer table, as the script finds it
  expect(MEASURE_SCRIPT).toContain("var page=root.hasAttribute('data-designed')&&pageColour();");
  // a page colour given only in a stylesheet makes it designed
  expect(isDesigned("<style>body { background-color: #eeeeee; }</style><p>x</p>")).toBe(true);
  expect(isDesigned("<style>.body { background: #eee }</style><p>x</p>")).toBe(false);
});

test("the actual-size page opens fitted to the mail's width, then pinches", () => {
  // the mail's width as the reader measured it, and the full page's padding either side
  const fitted = mailDocument('<table width="680"><tr><td>Total</td></tr></table>', { remote: false, dark: false, designed: true, full: true, width: 680.4 });
  expect(fitted).toContain('content="width=705, minimum-scale=0.25, maximum-scale=5"');
  expect(fitted).not.toContain("initial-scale");
  // no width known: the screen's, at 100%
  expect(mailDocument("<p>x</p>", { remote: false, dark: false, full: true })).toContain("width=device-width, initial-scale=1, minimum-scale=0.25");
  // the reader's page is never laid out wider than the screen
  expect(mailDocument("<p>x</p>", { remote: false, dark: false, width: 900 })).toContain("width=device-width, initial-scale=1, maximum-scale=4");
});

test("a designed mail's page colour is known before it draws", () => {
  expect(pageOf('<body bgcolor="#efe9df"><table width="600"></table></body>')).toBe("#efe9df");
  expect(pageOf('<body style="margin:0;background:#f4f4f5"><p>x</p></body>')).toBe("#f4f4f5");
  expect(pageOf("<p>x</p>")).toBeUndefined();
});

test("each paragraph of written mail reads its own way; designed mail keeps the directions it sets", () => {
  const rule = "unicode-bidi:plaintext";
  expect(mailDocument('<div dir="ltr"><p>مرحباً سام،</p><p>Hello</p></div>', { remote: false, dark: false, designed: false })).toContain(rule);
  expect(mailDocument("<table><tr><td>x</td></tr></table>", { remote: false, dark: false, designed: true })).not.toContain(rule);
});

// A newsletter with its own dark mode: WebKit applies its `prefers-color-scheme: dark` styles whenever the phone is
// dark, whatever the page says, so on Tern's light card its paragraphs were Tern's near-black on the mail's own dark
// page. Such a mail is shown dark, in its own colours, as Mail shows it; in light mode nothing changes.
const OWN_DARK = `<html><head><style>body{background:#f4f4f5}@media (prefers-color-scheme: dark){body{background:#111827!important}}</style></head><body bgcolor="#f4f4f5"><table width="560"><tr><td><p>Hi</p></td></tr></table></body></html>`;

test("a mail that brings its own dark mode says so: a dark media query, or a colour scheme naming dark", () => {
  expect(bringsOwnDark(OWN_DARK)).toBe(true);
  expect(bringsOwnDark('<meta name="color-scheme" content="light dark"><table width="600"></table>')).toBe(true);
  expect(bringsOwnDark('<meta content="light dark" name="supported-color-schemes"><table width="600"></table>')).toBe(true);
  expect(bringsOwnDark("<style>:root{color-scheme: light dark;}</style>")).toBe(true);
  expect(bringsOwnDark('<meta name="color-scheme" content="light"><style>:root{color-scheme:light}</style>')).toBe(false);
  expect(bringsOwnDark('<p>We sell dark chocolate. Our colour scheme: navy.</p>')).toBe(false);
  expect(bringsOwnDark('<table width="600" bgcolor="#fff"><tr><td>Sale</td></tr></table>')).toBe(false);
});

test("in dark mode a designed mail with its own dark mode is dark, its page its own; without one it keeps its light card", () => {
  const dark = mailDocument(OWN_DARK, { remote: false, dark: true });
  expect(dark).toContain('content="dark"');
  expect(dark).toContain("data-own-dark");
  expect(dark).toContain("data-dark");
  // its page colour is read once its dark styles apply: the light bgcolor would flash white first
  expect(dark).toContain("background:transparent;border-radius:12px");
  expect(dark).not.toContain("background:#f4f4f5;border-radius");
  expect(dark).toContain("color:#f2f2f7");
  const light = mailDocument(OWN_DARK, { remote: false, dark: false });
  expect(light).toContain('content="light"');
  expect(light).not.toContain("data-own-dark");
  expect(light).toContain("background:#f4f4f5;border-radius");
  const plain = mailDocument('<table width="600" bgcolor="#ffffff"><tr><td>Sale</td></tr></table>', { remote: false, dark: true });
  expect(plain).toContain('content="light"');
  expect(plain).not.toContain("data-own-dark");
  // the reader decides on the whole mail, so the quote's being shown or not can't change it
  expect(mailDocument("<table width=600></table>", { remote: false, dark: true, ownDark: true })).toContain("data-own-dark");
});

test("a mail whose dark styles leave its page light gets dark ink on it; else its dark text is lifted", () => {
  // the script reads the page colour first, then either inks a light page or lifts near-black text on a dark one
  expect(MEASURE_SCRIPT).toContain("hasAttribute('data-own-dark')&&p&&p[3]>0.5&&lum(p)>0.4");
  expect(MEASURE_SCRIPT.indexOf("var page=")).toBeLessThan(MEASURE_SCRIPT.indexOf("adapt(root,false)"));
});

// At the larger text sizes a newsletter's unsized words (its button's) grew with Dynamic Type while its sized ones
// stayed, so "Read the edition" outgrew the paragraphs around it and the 600 px layout it sat in.
test("written mail's text follows Dynamic Type; a designed mail keeps its own type", () => {
  expect(mailDocument("<p>Hi</p>", { remote: false, dark: false, scale: 2 })).toContain("font:32px/1.45");
  expect(mailDocument('<table width="600"><tr><td><a href="#">Read</a></td></tr></table>', { remote: false, dark: false, scale: 2 })).toContain("font:16px/1.45");
  expect(mailDocument("<p>Hi</p>", { remote: false, dark: false, scale: 9 })).toContain("font:51.2px/1.45");
});
