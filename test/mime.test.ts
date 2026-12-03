import { expect, test } from "bun:test";
import { b64url, buildRaw, composedText, draftPreview, forwardFor, fromGmail, invalidAddresses, parseAddressList, quoteFor } from "../src/server/mime";

test("parses address lists with quotes and commas", () => {
  expect(parseAddressList(`"Lovelace, Ada" <Ada@Example.com>, bob@example.com`)).toEqual([
    { name: "Lovelace, Ada", email: "ada@example.com" },
    { name: "", email: "bob@example.com" },
  ]);
});

test("splits address lists on semicolons too", () => {
  expect(parseAddressList("a@b.com; c@d.com;")).toEqual([
    { name: "", email: "a@b.com" },
    { name: "", email: "c@d.com" },
  ]);
  expect(parseAddressList(`"Lee; Jordan" <jo@x.io>`)).toEqual([{ name: "Lee; Jordan", email: "jo@x.io" }]);
});

test("names the entries that aren't email addresses", () => {
  expect(invalidAddresses(`"Lovelace, Ada" <ada@example.com>, bob@example.co.uk; c@d.io`)).toEqual([]);
  expect(invalidAddresses("")).toEqual([]);
  expect(invalidAddresses("not-an-address")).toEqual(["not-an-address"]);
  expect(invalidAddresses("ada@example.com, bob, Carol <carol@>, dan@localhost, e f@x.io")).toEqual(["bob", "Carol <carol@>", "dan@localhost", "e f@x.io"]);
});

test("reads text, html and attachments from a Gmail payload", () => {
  const m = fromGmail("acc", {
    id: "m1", threadId: "t1", labelIds: ["INBOX", "UNREAD"], snippet: "Hi &amp; bye", internalDate: "1700000000000",
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "From", value: "Priya <priya@x.io>" },
        { name: "To", value: "sam@x.io" },
        { name: "Subject", value: "Roadmap" },
        { name: "Message-ID", value: "<abc@x.io>" },
      ],
      parts: [
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: b64url.encode("Hello there") } },
          { mimeType: "text/html", body: { data: b64url.encode("<p>Hello <b>there</b></p>") } },
        ] },
        { mimeType: "application/pdf", filename: "deck.pdf", partId: "2", body: { attachmentId: "att1", size: 1234 } },
      ],
    },
  });
  expect(m.from_name).toBe("Priya");
  expect(m.text).toBe("Hello there");
  expect(m.html).toContain("<b>there</b>");
  expect(m.snippet).toBe("Hi & bye");
  expect(m.attachments).toEqual([{ id: "att1", filename: "deck.pdf", mimeType: "application/pdf", size: 1234 }]);
  expect(m.message_id).toBe("<abc@x.io>");
});

test("builds a threaded reply with encoded headers", () => {
  const raw = Buffer.from(
    buildRaw({
      from: { name: "Sam Rivera", email: "sam@x.io" }, to: [{ name: "", email: "priya@x.io" }], subject: "Re: Café ☕",
      text: "Sounds good", inReplyTo: "<abc@x.io>",
    }),
    "base64url",
  ).toString();
  expect(raw).toContain("To: priya@x.io");
  expect(raw).toContain("Subject: =?UTF-8?B?");
  expect(raw).toContain("In-Reply-To: <abc@x.io>");
  expect(raw).toContain("References: <abc@x.io>");
  expect(raw).not.toContain("Cc:");
  const [head] = raw.split("\r\n\r\n");
  expect(head.split("\r\n").every((l) => /^[\w-]+: /.test(l))).toBe(true);
});

test("the plain-text part keeps the editor's lines, lists and links", () => {
  expect(composedText("Hi Bo,<div><br></div><div>Two things &amp; a <i>link</i>:</div><ol><li>the <a href=\"https://x.io/a?b=1&amp;c=2\">deck</a></li><li>dinner<ul><li>Sunday</li></ul></li></ol><div>Sam</div>")).toBe(
    "Hi Bo,\n\nTwo things & a link:\n1. the deck (https://x.io/a?b=1&c=2)\n2. dinner\n  - Sunday\nSam",
  );
  // a link whose words are its address isn't spelled out twice
  expect(composedText('<a href="https://x.io">https://x.io</a> or <a href="mailto:bo@x.io">bo@x.io</a>')).toBe("https://x.io or bo@x.io");
  expect(composedText("<p>One</p><p>Two</p>")).toBe("One\n\nTwo");
});

test("a draft previews as what you wrote, not the mail it quotes or forwards", () => {
  const m = {
    id: "m1", account_id: "a", thread_id: "t", internal_date: Date.UTC(2026, 11, 2, 9, 30), from_name: "Bo Lee", from_email: "bo@x.io",
    to: [{ name: "", email: "me@x.io" }], cc: [], subject: "Lunch?", snippet: "", text: "Lunch on Friday?\n\nBo", html: "", labels: ["INBOX"],
    message_id: "", references: "", attachments: [],
  };
  // a reply just opened on the phone: nothing written yet, only the quote the server adds
  expect(draftPreview(quoteFor(m).text, "On Tue, Dec 2, 2026 at 9:30 AM, Bo Lee <bo@x.io> wrote: > Lunch on Friday?")).toBe("");
  expect(draftPreview(`Sure,\nnoon works.${quoteFor(m).text}`)).toBe("Sure, noon works.");
  expect(draftPreview(`FYI${forwardFor(m).text}`)).toBe("FYI");
  // Gmail wraps a long attribution onto two lines
  expect(draftPreview("Thanks!\r\n\r\nOn Tue, Dec 2, 2026 at 9:30 AM, Bo Lee <\r\nbo@x.io> wrote:\r\n> Lunch?\r\n")).toBe("Thanks!");
  // your own words that happen to say "wrote:" stay, as does a plain draft
  expect(draftPreview("On Monday she wrote: the plan is set.\nMore soon")).toBe("On Monday she wrote: the plan is set. More soon");
  expect(draftPreview("  just   this \n")).toBe("just this");
  // no text part: Gmail's snippet, cut the same way
  expect(draftPreview("", "Sounds good On Tue, Dec 2, 2026 at 9:30 AM Bo Lee &lt;bo@x.io&gt; wrote: &gt; Lunch?")).toBe("Sounds good");
});

test("a quoted name with an escaped quote and a comma in it is one address", () => {
  expect(parseAddressList(`"Bob \\"B, Jr" <bob@x.io>, "C:\\\\ Dee" <dee@x.io>, eve@x.io`)).toEqual([
    { name: `Bob "B, Jr`, email: "bob@x.io" },
    { name: "C:\\ Dee", email: "dee@x.io" },
    { name: "", email: "eve@x.io" },
  ]);
  expect(invalidAddresses(`"Bob \\"B, Jr" <bob@x.io>`)).toEqual([]);
});

test("a draft's own words that say \"On … wrote:\" stay in its preview", () => {
  // no quote under it: the last line is yours
  expect(draftPreview("See you then.\nOn Friday Ann wrote:")).toBe("See you then. On Friday Ann wrote:");
  // a snippet's quote line is Gmail's, with a date and an address; words of your own aren't
  expect(draftPreview("", "On it, as Ann wrote: we go Friday")).toBe("On it, as Ann wrote: we go Friday");
  expect(draftPreview("", "On it. On Tue, Dec 2, 2026 at 9:30 AM Bo Lee <bo@x.io> wrote: > Lunch?")).toBe("On it.");
});
