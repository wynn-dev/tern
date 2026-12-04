import { deflateSync } from "node:zlib";
import type { Account, Message } from "./db";

/**
 * The demo's hard mail to read, as real clients send it: a long Gmail thread where every reply carries the whole
 * history quoted below it, an Outlook reply in near-black inline colours with a table wider than a phone, a
 * newsletter of remote images, a plain-text reply whose "On … wrote:" line wraps, and attachments of several kinds.
 */
export function demoReadingMail(accounts: Account[], now: number): { messages: Message[]; ai: { account: string; thread: string; summary: string; category: string; priority: number }[] } {
  const H = 3600_000;
  const [personal, work, studio] = accounts;
  const messages: Message[] = [];
  const ai: { account: string; thread: string; summary: string; category: string; priority: number }[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const date = (ms: number) =>
    new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const me = (a: Account) => ({ name: a.name, email: a.email });

  // ---- a long Gmail thread: each reply quotes everything before it ----
  {
    const people = {
      priya: { name: "Priya Natarajan", email: "priya@northwind.io" },
      tomas: { name: "Tomás Ortega", email: "tomas@northwind.io" },
      dana: { name: "Dana Kim", email: "dana@northwind.io" },
      me: me(work),
    };
    const turns: [keyof typeof people, string][] = [
      ["priya", "Hi all,\n\nWe've got budget for a two-day team offsite in January. I'd like us to pick a place and dates by Friday. Options so far: Lisbon, Porto, or somewhere in the Ardennes we can drive to.\n\nThoughts?\nPriya"],
      ["tomas", "Porto gets my vote. Direct flights from AMS, cheaper than Lisbon in January, and the food is ridiculous."],
      ["dana", "I'm out the week of the 12th, so anything but that works for me. Slight preference for somewhere we can drive to, fewer flights for the team in Berlin is fine either way though."],
      ["me", "Porto works for me. I can look at venues with a room big enough for the planning sessions, maybe something near Ribeira."],
      ["priya", "Great, Porto it is unless anyone objects by tomorrow. Sam, can you shortlist 3 venues with prices? Budget is about €350 per person per night including the meeting room."],
      ["tomas", "One ask: can we keep the second afternoon free? Last time we did sessions back to back and everyone was fried by 4pm."],
      ["dana", "+1 to Tomás. Also we should make sure the venue has decent wifi, we'll want to demo the new latency dashboard."],
      ["me", "Shortlist:\n\n1. Torel Palace, €320 pp/night, room for 16, river view\n2. The Yeatman, €410 pp/night, way over budget but they offered 15% off\n3. Casa da Música area Airbnb + a coworking room, about €260 pp/night all in\n\nI'd go with Torel. Wifi is fibre at all three."],
      ["priya", "Torel looks perfect. Let's hold 22–23 January. Sam, can you ask them for a quote in writing?"],
      ["tomas", "Booked my flights already 🙃 KL1703 on the 21st, back on the 24th."],
      ["dana", "Same flight as Tomás. Who's sorting dinner on the first night?"],
      ["me", "Quote from Torel attached to the calendar invite, €5,120 for 8 people, 2 nights, meeting room both days. I'll sort dinner, thinking Cantinho do Avillez."],
      ["priya", "Approved. Thanks everyone, this is going to be good. I'll send an agenda next week."],
    ];
    const thread = "demo-offsite";
    let quote = "";
    let quoteText = "";
    turns.forEach(([who, body], i) => {
      const from = people[who];
      const at = now - (60 - i * 4.2) * H;
      const html = `<div dir="ltr">${esc(body).replace(/\n/g, "<br>")}</div>${quote}`;
      const text = body + quoteText;
      messages.push({
        id: `${thread}-${i}`, account_id: work.id, thread_id: thread, internal_date: at, from_name: from.name, from_email: from.email,
        to: Object.values(people).filter((p) => p.email !== from.email), cc: [],
        subject: i ? "Re: Team offsite in January" : "Team offsite in January", snippet: body.replace(/\s+/g, " ").slice(0, 140), text, html,
        labels: ["INBOX", ...(i >= turns.length - 2 ? ["UNREAD"] : []), ...(from.email === work.email ? ["SENT"] : [])],
        message_id: `<${thread}-${i}@demo>`, references: "", attachments: [],
      });
      const attribution = `On ${date(at)} ${esc(from.name)} &lt;<a href="mailto:${from.email}">${from.email}</a>&gt; wrote:`;
      quote = `<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${attribution}<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${html}</blockquote></div>`;
      quoteText = `\n\nOn ${date(at)} ${from.name} <${from.email}> wrote:\n${text.split("\n").map((l) => `> ${l}`).join("\n")}`;
    });
    ai.push({ account: work.id, thread, summary: "Offsite in Porto 22–23 Jan at Torel Palace approved; Sam sorts dinner", category: "work", priority: 2 });
  }

  // ---- Outlook: near-black inline colours, a wide table, a signature, and the original below a rule ----
  {
    const thread = "demo-outlook";
    const rows = [["Region", "Q1", "Q2", "Q3", "Q4 (forecast)", "YoY"], ["EMEA", "€1,204,330", "€1,318,902", "€1,402,118", "€1,560,000", "+18.2%"], ["North America", "€2,881,004", "€2,790,551", "€3,012,876", "€3,240,000", "+9.6%"], ["APAC", "€640,212", "€702,980", "€755,431", "€820,000", "+24.1%"]];
    const table = `<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;border:none;width:640px"><tbody>${rows
      .map((r, i) => `<tr>${r.map((c) => `<td style="border:solid #BFBFBF 1.0pt;padding:4pt 6pt;${i ? "" : "background:#DEEAF6;"}"><p class="MsoNormal"><span style="font-size:10.0pt;color:#1F1F1F">${i ? c : `<b>${c}</b>`}</span></p></td>`).join("")}</tr>`)
      .join("")}</tbody></table>`;
    const html = `<html><head><style>p.MsoNormal{margin:0cm;font-size:11.0pt;font-family:"Calibri",sans-serif;}</style></head><body lang="EN-US" link="#0563C1" vlink="#954F72">
<div class="WordSection1">
<p class="MsoNormal"><span style="color:#1F1F1F">Hi Sam,</span></p><p class="MsoNormal"><span style="color:#1F1F1F">&nbsp;</span></p>
<p class="MsoNormal"><span style="color:#1F1F1F">Here are the regional numbers for the board deck, as discussed. The Q4 column is still a forecast; I'll have actuals on the 8th. <b>Please don't share outside the leadership group yet.</b></span></p><p class="MsoNormal"><span style="color:#1F1F1F">&nbsp;</span></p>
${table}
<p class="MsoNormal"><span style="color:#1F1F1F">&nbsp;</span></p>
<p class="MsoNormal"><span style="color:#1F1F1F">The full workbook is attached, with the breakdown by product line on the second sheet. <span style="color:#C00000">Note the APAC Q2 figure was restated</span> after the audit.</span></p><p class="MsoNormal"><span style="color:#1F1F1F">&nbsp;</span></p>
<p class="MsoNormal"><span style="color:#1F1F1F">Best regards,</span></p>
<p class="MsoNormal"><b><span style="font-size:10.0pt;color:#002060">Margaret Okafor</span></b><span style="font-size:10.0pt;color:#595959"><br>VP Finance, Northwind<br>+31 20 794 1180 | <a href="https://northwind.io">northwind.io</a></span></p>
<div id="appendonsend"></div>
<hr style="display:inline-block;width:98%" tabindex="-1">
<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt" color="#000000"><b>From:</b> Sam Rivera &lt;sam@northwind.io&gt;<br><b>Sent:</b> ${date(now - 30 * H)}<br><b>To:</b> Margaret Okafor &lt;margaret@northwind.io&gt;<br><b>Subject:</b> Regional numbers for the board deck</font><div>&nbsp;</div></div>
<div><p class="MsoNormal"><span style="color:#000000">Hi Margaret, could you send me the regional revenue split by quarter for the deck? Thanks, Sam</span></p></div>
</div></body></html>`;
    messages.push({
      id: `${thread}-0`, account_id: work.id, thread_id: thread, internal_date: now - 5 * H, from_name: "Margaret Okafor", from_email: "margaret@northwind.io",
      to: [me(work)], cc: [{ name: "Priya Natarajan", email: "priya@northwind.io" }, { name: "", email: "board-deck@northwind.io" }],
      subject: "RE: Regional numbers for the board deck", snippet: "Hi Sam, Here are the regional numbers for the board deck, as discussed. The Q4 column is still a forecast; I'll have actuals on the 8th.",
      text: "Hi Sam,\n\nHere are the regional numbers for the board deck, as discussed.", html, labels: ["INBOX", "UNREAD"], message_id: `<${thread}-0@demo>`, references: "",
      attachments: [
        { id: "a1", filename: "Regional revenue Q1-Q4 2026 (board, confidential) v3 FINAL.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 2_481_904 },
        { id: "a2", filename: "Board deck notes.pdf", mimeType: "application/pdf", size: 184_220 },
        { id: "a3", filename: "chart.png", mimeType: "image/png", size: 92_118 },
        { id: "a4", filename: "Revenue by region.svg", mimeType: "image/svg+xml", size: 1_204 },
      ],
    });
    ai.push({ account: work.id, thread, summary: "Margaret sent regional revenue by quarter for the board deck; Q4 is a forecast", category: "work", priority: 3 });
  }

  // ---- a newsletter of remote images and a 600 px layout ----
  {
    const thread = "demo-newsletter";
    const img = (seed: string, w: number, h: number) => `<img src="https://picsum.photos/seed/${seed}/${w * 2}/${h * 2}" width="${w}" height="${h}" alt="" style="display:block;border:0;width:100%;max-width:${w}px;height:auto">`;
    const story = (seed: string, kicker: string, title: string, body: string) =>
      `<tr><td style="padding:0 0 28px">${img(seed, 600, 300)}<p style="margin:16px 24px 4px;font:600 12px/1.4 Georgia,serif;letter-spacing:1px;text-transform:uppercase;color:#b4532a">${kicker}</p><h2 style="margin:0 24px 8px;font:700 24px/1.25 Georgia,serif;color:#1a1a1a">${title}</h2><p style="margin:0 24px;font:16px/1.6 Georgia,serif;color:#3d3d3d">${body} <a href="https://example.com/read" style="color:#b4532a">Read more →</a></p></td></tr>`;
    const html = `<!doctype html><html><body style="margin:0;padding:0;background:#efe9df">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#efe9df"><tr><td align="center" style="padding:24px 0">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fffdf8">
<tr><td style="padding:28px 24px;border-bottom:3px solid #1a1a1a"><span style="font:700 30px/1 Georgia,serif;color:#1a1a1a">The Long Weekend</span><br><span style="font:13px/2 Georgia,serif;color:#7a7a7a">Issue 112 · Slow travel, good food, better maps</span></td></tr>
<tr><td style="height:24px"></td></tr>
${story("porto", "Portugal", "Forty-eight hours in Porto, in the rain", "The city is at its best when the tourists leave. We walked from Foz to Ribeira and ate our way back up the hill.")}
${story("alps", "Trains", "The night train is back, and it's good now", "New sleepers on the Vienna–Paris line have showers, proper beds, and a dining car that serves breakfast as you cross the Rhine.")}
${story("market", "Food", "What to cook from a January market", "Bitter leaves, blood oranges and the last of the squash. Five recipes that don't need a plan.")}
<tr><td style="padding:20px 24px;background:#1a1a1a;font:12px/1.6 Helvetica,Arial,sans-serif;color:#a8a8a8">You're getting this because you subscribed at thelongweekend.co. <a href="https://example.com/unsubscribe" style="color:#ffffff">Unsubscribe</a> · <a href="https://example.com/prefs" style="color:#ffffff">Preferences</a><br>The Long Weekend, Keizersgracht 123, 1015 CJ Amsterdam</td></tr>
</table></td></tr></table></body></html>`;
    messages.push({
      id: `${thread}-0`, account_id: personal.id, thread_id: thread, internal_date: now - 3 * H, from_name: "The Long Weekend", from_email: "hello@thelongweekend.co",
      to: [me(personal)], cc: [], subject: "48 hours in Porto, the night train, and a January market", snippet: "Forty-eight hours in Porto, in the rain. The night train is back, and it's good now.",
      text: "Forty-eight hours in Porto, in the rain.", html, labels: ["INBOX"], message_id: `<${thread}-0@demo>`, references: "", attachments: [],
    });
    ai.push({ account: personal.id, thread, summary: "Travel newsletter: Porto in winter, night trains, January recipes", category: "newsletters", priority: 0 });
  }

  // ---- newsletters as their senders build them: a responsive two-column one, a fixed-width receipt, a Substack post ----
  {
    const pic = (seed: string, w: number, h: number, style = "") =>
      `<img src="https://picsum.photos/seed/${seed}/${w * 2}/${h * 2}" width="${w}" height="${h}" alt="" style="display:block;border:0;${style}">`;
    const letter = (thread: string, acc: Account, ago: number, from: [string, string], subject: string, snippet: string, html: string, summary: string) => {
      messages.push({
        id: `${thread}-0`, account_id: acc.id, thread_id: thread, internal_date: now - ago * H, from_name: from[0], from_email: from[1],
        to: [me(acc)], cc: [], subject, snippet, text: snippet, html, labels: ["INBOX"], message_id: `<${thread}-0@demo>`, references: "", attachments: [],
      });
      ai.push({ account: acc.id, thread, summary, category: "newsletters", priority: 0 });
    };

    // a product update in the email builders' shape: 600 px, and media queries that stack it on a phone
    const card = (seed: string, title: string, body: string) =>
      `<td class="col" width="282" valign="top" style="padding:0 9px 18px">${pic(seed, 264, 150, "width:100%;height:auto;border-radius:8px")}<h3 style="margin:12px 0 4px;font:600 17px/1.3 Helvetica,Arial,sans-serif;color:#101828">${title}</h3><p style="margin:0;font:14px/1.5 Helvetica,Arial,sans-serif;color:#475467">${body}</p></td>`;
    letter("demo-news-linear", work, 20, ["Linear", "changelog@linear.app"], "Linear changelog: Projects timeline, faster search, and Asks",
      "Plan projects on a timeline, find anything with search that's twice as fast, and turn Slack messages into issues with Asks.",
      `<!doctype html><html><head><style>
.container{width:600px}
@media only screen and (max-width:620px){.container{width:100%!important}.col{display:block!important;width:100%!important;box-sizing:border-box}.hero{font-size:26px!important}.pad{padding-left:18px!important;padding-right:18px!important}}
</style></head><body bgcolor="#f2f4f7" style="margin:0;padding:0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f2f4f7"><tr><td align="center" style="padding:32px 0">
<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="border-radius:12px">
<tr><td class="pad" style="padding:32px 40px 8px"><span style="font:600 13px/1 Helvetica,Arial,sans-serif;letter-spacing:.5px;color:#5e6ad2">CHANGELOG · DECEMBER 2026</span>
<h1 class="hero" style="margin:12px 0 10px;font:700 32px/1.2 Helvetica,Arial,sans-serif;color:#101828">Projects, now on a timeline</h1>
<p style="margin:0 0 24px;font:16px/1.6 Helvetica,Arial,sans-serif;color:#475467">See every project laid out across the quarter, drag to change dates, and spot the ones that overlap before they collide.</p>
<a href="https://example.com/changelog" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#5e6ad2;color:#ffffff;font:600 15px/1 Helvetica,Arial,sans-serif;text-decoration:none">See what's new</a></td></tr>
<tr><td style="padding:28px 31px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${card("timeline", "Timeline view", "Every project across the quarter, with milestones you can drag.")}
${card("search", "Search, twice as fast", "Results as you type, across issues, docs and comments.")}
</tr><tr>
${card("asks", "Asks", "Turn a Slack message into an issue without leaving the thread.")}
${card("keys", "New shortcuts", "Press G then T to jump to your team's triage queue.")}
</tr></table></td></tr>
<tr><td class="pad" style="padding:8px 40px 32px;font:12px/1.6 Helvetica,Arial,sans-serif;color:#98a2b3">You're receiving this because you're a member of Northwind on Linear. <a href="https://example.com/unsubscribe" style="color:#5e6ad2">Unsubscribe</a><br>Linear Orbit, Inc. · 548 Market St, San Francisco, CA</td></tr>
</table></td></tr></table></body></html>`,
      "Linear's December changelog: project timeline, faster search, Asks from Slack");

    // a receipt laid out at a fixed 680 px with small type, as the big stores send them: no media queries at all
    const line = (item: string, sub: string, price: string) =>
      `<tr><td width="64" style="padding:14px 0;border-bottom:1px solid #e5e5ea"><div style="width:48px;height:48px;border-radius:10px;background:#f2f2f7"></div></td><td style="padding:14px 0;border-bottom:1px solid #e5e5ea;font:12px/1.5 Helvetica,Arial,sans-serif;color:#1d1d1f"><b>${item}</b><br><span style="color:#86868b">${sub}</span></td><td align="right" style="padding:14px 0;border-bottom:1px solid #e5e5ea;font:600 12px/1.5 Helvetica,Arial,sans-serif;color:#1d1d1f">${price}</td></tr>`;
    letter("demo-news-receipt", personal, 30, ["Bolt Store", "no_reply@email.boltstore.com"], "Your receipt from Bolt Store",
      "Order W1928374650 · Billed to Sam Rivera · Total €1,247.00",
      `<!doctype html><html><body style="margin:0;background:#ffffff">
<table width="680" align="center" cellpadding="0" cellspacing="0" style="font:12px/1.5 Helvetica,Arial,sans-serif;color:#1d1d1f">
<tr><td colspan="2" style="padding:24px 0 18px"><span style="font:600 26px/1 Helvetica,Arial,sans-serif">Bolt</span></td><td align="right" style="padding:24px 0 18px;font:600 24px/1 Helvetica,Arial,sans-serif;color:#86868b">Receipt</td></tr>
<tr><td colspan="3" bgcolor="#f5f5f7" style="padding:12px 16px;border-radius:8px"><table width="100%" cellpadding="0" cellspacing="0" style="font:10px/1.5 Helvetica,Arial,sans-serif;color:#86868b"><tr>
<td valign="top">ORDER ID<br><span style="font-size:12px;color:#0066cc">W1928374650</span></td><td valign="top">DATE<br><span style="font-size:12px;color:#1d1d1f">2 Dec 2026</span></td><td valign="top">BILLED TO<br><span style="font-size:12px;color:#1d1d1f">Sam Rivera<br>Keizersgracht 123<br>1015 CJ Amsterdam</span></td><td valign="top" align="right">TOTAL<br><span style="font:600 14px/1.5 Helvetica,Arial,sans-serif;color:#1d1d1f">€1,247.00</span></td>
</tr></table></td></tr>
<tr><td colspan="3" style="padding:22px 0 4px;font:600 14px/1 Helvetica,Arial,sans-serif">Items</td></tr>
${line("Bolt Air 13-inch", "Midnight · 16 GB · 512 GB", "€1,149.00")}
${line("USB-C to MagSafe Cable (2 m)", "Silver", "€49.00")}
${line("Bolt Care+ for Air", "Monthly, renews 2 Jan 2027", "€49.00")}
<tr><td></td><td align="right" style="padding:14px 12px 4px;color:#86868b">Subtotal</td><td align="right" style="padding:14px 0 4px">€1,247.00</td></tr>
<tr><td></td><td align="right" style="padding:4px 12px;color:#86868b">VAT (21%, included)</td><td align="right" style="padding:4px 0">€216.42</td></tr>
<tr><td></td><td align="right" style="padding:8px 12px;font-weight:600">Total</td><td align="right" style="padding:8px 0;font:600 16px/1.2 Helvetica,Arial,sans-serif">€1,247.00</td></tr>
<tr><td colspan="3" style="padding:28px 0;font:10px/1.6 Helvetica,Arial,sans-serif;color:#86868b">Questions about this order? Visit <a href="https://example.com/support" style="color:#0066cc">Bolt Support</a>. You can return eligible items within 14 days. Bolt Distribution International Ltd., Hollyhill Industrial Estate, Cork, Ireland. VAT ID IE9700053D.</td></tr>
</table></body></html>`,
      "Bolt Store receipt for a Bolt Air laptop and cable, €1,247 total");

    // a writer's post, as Substack sends one: one narrow column of big serif text, a wide image, a button
    letter("demo-news-post", personal, 44, ["Field Notes", "fieldnotes@substack.com"], "The maps we draw in our heads",
      "Why you can find your way around a city you lived in twenty years ago, and still get lost in the one you live in now.",
      `<!doctype html><html><body style="margin:0;background:#ffffff">
<div style="max-width:550px;margin:0 auto;padding:24px 16px;font:18px/1.6 Georgia,'Times New Roman',serif;color:#363737">
<p style="margin:0 0 6px;font:13px/1.4 -apple-system,Helvetica,sans-serif;color:#868787">Field Notes · Dec 1</p>
<h1 style="margin:0 0 8px;font:700 32px/1.2 -apple-system,Helvetica,sans-serif;color:#363737">The maps we draw in our heads</h1>
<h3 style="margin:0 0 20px;font:400 20px/1.4 -apple-system,Helvetica,sans-serif;color:#757575">Why you can find your way around a city you left twenty years ago, and still get lost in the one you live in now</h3>
${pic("maps", 550, 330, "width:100%;max-width:550px;height:auto;margin:0 0 6px")}
<p style="margin:0 0 24px;font:13px/1.4 -apple-system,Helvetica,sans-serif;color:#868787;text-align:center">Amsterdam, as a cartographer drew it in 1649</p>
<p>My grandmother could walk you from the station to her childhood school in a town she hadn't seen since 1961. She'd tell you where the baker was, which corner flooded, where the dog lived that chased bicycles.</p>
<p>I have lived in my current neighbourhood for six years, and last week I walked ten minutes in the wrong direction looking for a pharmacy I pass every day.</p>
<p>The difference, it turns out, isn't memory. It's attention.</p>
<p style="text-align:center;margin:32px 0"><a href="https://example.com/subscribe" style="display:inline-block;padding:12px 22px;border-radius:6px;background:#ff6719;color:#ffffff;font:600 15px/1 -apple-system,Helvetica,sans-serif;text-decoration:none">Subscribe to Field Notes</a></p>
<p style="margin:32px 0 0;font:12px/1.5 -apple-system,Helvetica,sans-serif;color:#868787;text-align:center">© 2026 Field Notes · <a href="https://example.com/unsubscribe" style="color:#868787">Unsubscribe</a></p>
</div></body></html>`,
      "Essay on mental maps: why old cities stay with us and attention matters more than memory");
  }

  // ---- plain text: a wrapped attribution line, a signature, and an image and a document attached ----
  {
    const thread = "demo-plain";
    const quoted = "Hi Ana,\n\nAttached are the moodboard and the revised sitemap. Let me know what you think!\n\nSam";
    messages.push({
      id: `${thread}-0`, account_id: studio.id, thread_id: thread, internal_date: now - 26 * H, from_name: studio.name, from_email: studio.email,
      to: [{ name: "Ana Ruiz", email: "ana@lumenhotels.com" }], cc: [], subject: "Moodboard + sitemap", snippet: quoted.replace(/\s+/g, " "), text: quoted, html: "",
      labels: ["SENT"], message_id: `<${thread}-0@demo>`, references: "",
      attachments: [{ id: "a1", filename: "moodboard.jpg", mimeType: "image/jpeg", size: 3_402_118 }, { id: "a2", filename: "sitemap-v2.pdf", mimeType: "application/pdf", size: 220_114 }],
    });
    const reply = `Love the moodboard, especially the second row. Two notes on the sitemap:\n\n- Can "Offers" sit under "Stay" instead of top level?\n- We need a page for the spa, see https://lumenhotels.com/spa for what's there now.\n\nCall me on +34 612 345 678 if easier.\n\nAna\n\n-- \nAna Ruiz\nDesign Lead, Lumen Hotels\n\nOn ${date(now - 26 * H)}, Studio K <\nhello@studiok.dev> wrote:\n${quoted.split("\n").map((l) => `> ${l}`).join("\n")}\n`;
    messages.push({
      id: `${thread}-1`, account_id: studio.id, thread_id: thread, internal_date: now - 2 * H, from_name: "Ana Ruiz", from_email: "ana@lumenhotels.com",
      to: [me(studio)], cc: [{ name: "Marco Bellini", email: "marco@lumenhotels.com" }], subject: "Re: Moodboard + sitemap", snippet: reply.replace(/\s+/g, " ").slice(0, 140), text: reply, html: "",
      labels: ["INBOX", "UNREAD"], message_id: `<${thread}-1@demo>`, references: "", attachments: [],
    });
    ai.push({ account: studio.id, thread, summary: "Ana likes the moodboard; wants Offers under Stay and a spa page", category: "work", priority: 2 });
  }

  // ---- a very long thread: an on-call handoff log, one short Gmail reply a day for 60 days ----
  {
    const thread = "demo-oncall";
    const crew = [
      { name: "Tomás Ortega", email: "tomas@northwind.io" },
      { name: "Dana Kim", email: "dana@northwind.io" },
      { name: "Priya Natarajan", email: "priya@northwind.io" },
      me(work),
    ];
    const notes = [
      "Quiet night. One page at 03:12 for shard-7 disk at 85%, cleared after compaction.",
      "Handing over. The reindex for tenant 4412 is still running, should finish by 10:00.",
      "Two pages, both the flaky health check on eu-west-2b. Silenced for 24h, ticket SRCH-430.",
      "Nothing to report. p99 stayed under 180 ms all night.",
      "Deploy of 2026.11.3 went out at 18:40, rolled back at 19:05 (query planner panic). Fix in review.",
    ];
    const count = 60;
    for (let i = 0; i < count; i++) {
      const from = crew[i % crew.length];
      const body = `${notes[i % notes.length]}${i % 7 === 3 ? "\n\nAlso: the runbook for shard moves is updated, see https://northwind.io/runbooks/shards." : ""}`;
      messages.push({
        id: `${thread}-${i}`, account_id: work.id, thread_id: thread, internal_date: now - (count - i) * 24 * H - 4 * H, from_name: from.name, from_email: from.email,
        to: crew.filter((p) => p.email !== from.email), cc: [],
        subject: i ? "Re: On-call handoff log" : "On-call handoff log", snippet: body.replace(/\s+/g, " ").slice(0, 140), text: body,
        html: `<div dir="ltr">${esc(body).replace(/\n/g, "<br>")}</div>`,
        labels: ["INBOX", ...(i === count - 1 ? ["UNREAD"] : []), ...(from.email === work.email ? ["SENT"] : [])],
        message_id: `<${thread}-${i}@demo>`, references: "", attachments: [],
      });
    }
    ai.push({ account: work.id, thread, summary: "Daily on-call handoffs; reindex for tenant 4412 and the eu-west-2b health check are open", category: "work", priority: 1 });
  }

  // ---- many attachments: photos from a venue visit, a long PDF, a big video and a file Gmail can't fetch ----
  {
    const thread = "demo-venue";
    const photos = ["Lobby", "Meeting room A", "Meeting room B", "River terrace", "Breakfast room", "Room 204", "Room 311", "Garden"].map((name, i) => ({
      id: `p${i}`, filename: `Torel ${name}.jpg`, mimeType: "image/jpeg", size: 2_400_000 + i * 310_000,
    }));
    messages.push({
      id: `${thread}-0`, account_id: work.id, thread_id: thread, internal_date: now - 3 * H, from_name: "Inês Carvalho", from_email: "events@torelpalace.pt",
      to: [me(work)], cc: [{ name: "Priya Natarajan", email: "priya@northwind.io" }], subject: "Photos and contract from today's visit",
      snippet: "Dear Sam, thank you for visiting today. As promised, the photos of the rooms we saw and the contract for 22–23 January.",
      text: "Dear Sam,\n\nThank you for visiting today. As promised, the photos of the rooms we saw, a short video of the terrace and the contract for 22–23 January.\n\nKind regards,\nInês Carvalho\nEvents, Torel Palace Porto",
      html: "",
      labels: ["INBOX", "UNREAD"], message_id: `<${thread}-0@demo>`, references: "",
      attachments: [
        ...photos,
        { id: "c1", filename: "Torel Palace — group contract, Northwind, 22-23 Jan 2027.pdf", mimeType: "application/pdf", size: 4_812_330 },
        { id: "v1", filename: "Terrace at sunset.mov", mimeType: "video/quicktime", size: 148_220_412 },
        { id: "z1", filename: "Floor plans.zip", mimeType: "application/zip", size: 18_004_221 },
      ],
    });
    ai.push({ account: work.id, thread, summary: "Torel sent photos of the rooms, a terrace video and the January contract", category: "work", priority: 2 });
  }

  return { messages, ai };
}

/**
 * The demo's attachments, made up on the spot: a one-page PDF naming the file, a picture for an image (its colours
 * from its id, so a mail's photos tell apart), a zip of floor plans. Other kinds have nothing behind them, as a file
 * Gmail can't fetch, so the phone's error state shows too.
 */
export function demoAttachment(name: string, type: string, id = ""): { body: string | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>; type: string; length?: number } | null {
  // a contract runs to several pages, to scroll through
  if (type === "application/pdf") return { body: pdf(name.replace(/\.pdf$/i, ""), /contract/i.test(name) ? 6 : 1), type };
  if (type === "image/svg+xml") return { body: barsSvg(), type };
  // a real PNG: a phone opens a file by its name, so SVG text in a .png or .jpg shows as a broken image
  if (type.startsWith("image/")) return { body: gradientPng(600, 400, id || name), type: "image/png" };
  // a real archive, which the phone can't show but can share on (to Files, which opens it)
  if (/zip/.test(type)) return { body: zip(["Ground floor", "First floor", "River terrace"].map((n) => ({ name: `Floor plans/${n}.pdf`, data: Buffer.from(pdf(n, 1), "latin1") }))), type };
  // a big file comes slowly, as over a phone's data, so its progress shows (blank frames: it's the wait being shown)
  if (type.startsWith("video/")) return { body: trickle(48 * 1024 * 1024, 8), type, length: 48 * 1024 * 1024 };
  return null;
}

/** `bytes` of zeros, sent a megabyte at a time over about `seconds`. */
function trickle(bytes: number, seconds: number): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  return new ReadableStream({
    async pull(c) {
      if (sent >= bytes) return c.close();
      await Bun.sleep((seconds * 1000 * chunk.length) / bytes);
      const part = chunk.subarray(0, Math.min(chunk.length, bytes - sent));
      sent += part.length;
      c.enqueue(part);
    },
  });
}

/** A small bar chart, as a mailed SVG is: a drawing a native image view can't show. */
function barsSvg(): string {
  const bars = [["EMEA", 182], ["Americas", 240], ["APAC", 131], ["LatAm", 74]] as const;
  const rows = bars
    .map(([name, v], i) => `<text x="0" y="${38 + i * 44}" font-size="15" fill="#555">${name}</text><rect x="90" y="${22 + i * 44}" width="${v}" height="22" rx="4" fill="#2f6fde"/><text x="${98 + v}" y="${38 + i * 44}" font-size="14" fill="#222">${v}k</text>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200" font-family="-apple-system, Helvetica, sans-serif"><rect width="400" height="200" fill="#fff"/>${rows}</svg>`;
}

/** The two ends of a photo's gradient: warm sand to sea for most, its own pair picked by its name. */
const GRADIENTS: [number[], number[]][] = [
  [[233, 196, 106], [42, 157, 143]],
  [[244, 162, 97], [38, 70, 83]],
  [[231, 111, 81], [233, 196, 106]],
  [[142, 202, 230], [33, 158, 188]],
  [[255, 183, 3], [251, 133, 0]],
  [[204, 213, 174], [96, 108, 56]],
  [[205, 180, 219], [162, 210, 255]],
  [[188, 108, 37], [40, 54, 24]],
];

/**
 * A diagonal gradient, written as an uncompressed-filter RGB PNG. Its colours are picked by `seed`: by the number it
 * ends with (a mail's attachment ids, p0, p1…, so the photos of one mail each get their own), else by a hash of it.
 */
export function gradientPng(w: number, h: number, seed = ""): Uint8Array<ArrayBuffer> {
  const n = /(\d+)$/.exec(seed);
  const [from, to] = GRADIENTS[(n ? Number(n[1]) : [...seed].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0)) % GRADIENTS.length];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      for (let k = 0; k < 3; k++) raw[o + k] = Math.round(from[k] + (to[k] - from[k]) * t);
    }
  }
  const chunk = (kind: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(kind, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

/** A zip of these files, stored as they are (no compression): what an unzip, Files or Finder all open. */
export function zip(files: { name: string; data: Buffer }[]): Uint8Array<ArrayBuffer> {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data);
    // version 2.0, UTF-8 names (bit 11), stored, a fixed date (2027-01-01)
    const head = (sig: number, size: number) => {
      const b = Buffer.alloc(size);
      b.writeUInt32LE(sig, 0);
      return b;
    };
    const lh = head(0x04034b50, 30);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(((2027 - 1980) << 9) | (1 << 5) | 1, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(f.data.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    local.push(lh, name, f.data);
    const ch = head(0x02014b50, 46);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    lh.copy(ch, 8, 6, 30);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + f.data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}

function crc32(b: Buffer): number {
  let c = ~0;
  for (const byte of b) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** The words on a demo PDF's page: enough lines to read as a document, in a thumbnail too. */
const BODY = [
  "This document sets out what was agreed for the stay: the rooms, the",
  "meeting room on both days, breakfast and the terrace for the evening.",
  "",
  "1. Rooms. Eight double rooms for two nights, arriving on the first day",
  "   from 15:00 and leaving on the third day by 11:00.",
  "2. Meeting room. Room A, set for eight, with a screen, from 09:00 to",
  "   18:00 on both days, with coffee at 10:30 and 15:30.",
  "3. Meals. Breakfast in the breakfast room from 07:00; lunch served in",
  "   the meeting room at 12:30. Dinner is not part of this agreement.",
  "4. Changes. Rooms may be released free of charge up to 14 days before",
  "   arrival; after that the first night is charged.",
  "5. Payment. A deposit of 30% on signing; the rest on departure.",
  "",
  "Signed for the hotel and for the guest, on the date below.",
];

function pdf(title: string, pages: number): string {
  const text = (s: string) => s.replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7e]/g, "-");
  // objects: 1 catalog, 2 pages, 3 font, then each page and its contents
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages; i++) {
    // a page that looks like one at a glance, even as a thumbnail: a coloured head with the title, then lines of text
    const body = BODY.map((l, j) => `${j ? "T* " : ""}(${text(l)}) Tj`).join(" ");
    const stream = [
      "q 0.12 0.24 0.38 rg 0 700 612 92 re f Q",
      `BT 1 1 1 rg /F1 ${i ? 16 : 20} Tf 54 738 Td (${text(i ? `${title}, page ${i + 1}` : title)}) Tj ET`,
      `BT 0.25 g /F1 11 Tf 16 TL 54 660 Td ${body} ET`,
      "q 0.8 g 54 160 m 300 160 l S Q",
      "BT 0.45 g /F1 9 Tf 54 146 Td (A demo attachment from Tern.) Tj ET",
    ].join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

/**
 * A big mailbox for measuring the phone's list (`TERN_DEMO_BULK=600 bun run demo`): this many more threads across the
 * three accounts, older than the rest of the demo's mail and spread over the months before it, two in three unread,
 * some with a reply, an attachment or a star. Off unless asked for, so the demo everyone sees stays as written.
 */
export function demoBulkMail(accounts: Account[], now: number, count: number): Message[] {
  const H = 3600_000;
  const senders: [string, string][] = [
    ["Ana Lima", "ana@lumenhotels.com"], ["Ben Okoro", "ben@okoro.studio"], ["Clara Nguyen", "clara@northwind.io"],
    ["David Reyes", "david@fieldnotes.co"], ["Elif Demir", "elif@paperplane.dev"], ["Felix Braun", "felix@braun-design.de"],
    ["GitHub", "notifications@github.com"], ["Linear", "notifications@linear.app"], ["Figma", "no-reply@figma.com"],
    ["Hana Sato", "hana@kitsune.jp"], ["Isaac Cohen", "isaac@cohenlaw.com"], ["Júlia Costa", "julia@porto.design"],
  ];
  const topics = [
    ["Quick question about the invoice", "Could you check whether the October invoice went out with the new VAT number? Finance is asking."],
    ["Notes from today's call", "Thanks for the time today. Summary: we keep the current scope, push the launch a week, and revisit pricing in January."],
    ["[tern] Pull request merged", "The change to the sync loop was merged into main. 3 files changed, 48 insertions, 12 deletions."],
    ["Design review: settings screen", "Left a few comments on the frame. The spacing under the section headers feels tight at the larger text sizes."],
    ["Lunch next week?", "I'm around Tuesday and Thursday, anywhere near the office works. Let me know what suits you."],
    ["Contract draft v3", "Attached is the third draft with the changes from legal marked up. The liability clause is the only open point."],
    ["Your weekly summary", "You closed 14 issues this week and opened 9. Two are overdue: SRCH-412 and SRCH-430."],
    ["Re: Photos from the shoot", "These came out really well. Could we get the full-resolution files for the hero and the two team shots?"],
  ];
  const out: Message[] = [];
  for (let i = 0; i < count; i++) {
    const acc = accounts[i % accounts.length];
    const [name, email] = senders[(i * 7) % senders.length];
    const [subject, body] = topics[i % topics.length];
    const thread = `demo-bulk-${i}`;
    // the rest of the demo is the last few days; these fill the months before it, a few hours apart
    const at = now - (96 + i * 5.5) * H;
    const unread = i % 3 !== 2;
    const labels = ["INBOX", ...(i % 11 === 4 ? ["STARRED"] : [])];
    const first: Message = {
      id: `${thread}-0`, account_id: acc.id, thread_id: thread, internal_date: at, from_name: name, from_email: email,
      to: [{ name: acc.name, email: acc.email }], cc: [], subject: `${subject} #${count - i}`, snippet: body.slice(0, 140), text: body, html: "",
      labels: [...labels, ...(unread ? ["UNREAD"] : [])], message_id: `<${thread}-0@demo>`, references: "",
      attachments: i % 5 === 1 ? [{ id: "a1", filename: `Document ${i}.pdf`, mimeType: "application/pdf", size: 120_000 + i * 97 }] : [],
    };
    out.push(first);
    if (i % 4 === 0) {
      out.push({
        ...first, id: `${thread}-1`, internal_date: at + 2 * H, from_name: acc.name, from_email: acc.email, to: [{ name, email }],
        subject: `Re: ${first.subject}`, snippet: "Thanks, I'll take a look and get back to you tomorrow.", text: "Thanks, I'll take a look and get back to you tomorrow.",
        labels: ["SENT", "INBOX"], message_id: `<${thread}-1@demo>`, attachments: [],
      });
    }
  }
  return out;
}

/**
 * Mail at the edges, for walking the phone through them (`TERN_DEMO_EDGES=1 bun run demo`): a fourth account with a
 * long name and address, a mail with no subject, one from an address with no name, right-to-left mail in Arabic and
 * Hebrew, a newsletter with its own dark mode, and two huge mails (a long plain-text log and a long HTML newsletter).
 * Off unless asked for, so the demo everyone sees stays as written.
 */
export function demoEdgeMail(accounts: Account[], now: number): Message[] {
  const H = 3600_000;
  const [personal, work] = accounts;
  const long = accounts[3] ?? work;
  const me = (a: Account) => ({ name: a.name, email: a.email });
  const mail = (thread: string, acc: Account, ago: number, from: [string, string], subject: string, text: string, html = "", unread = true): Message => ({
    id: `${thread}-0`, account_id: acc.id, thread_id: thread, internal_date: now - ago * H, from_name: from[0], from_email: from[1],
    to: [me(acc)], cc: [], subject, snippet: text.replace(/\s+/g, " ").slice(0, 140), text, html,
    labels: ["INBOX", ...(unread ? ["UNREAD"] : [])], message_id: `<${thread}-0@demo>`, references: "", attachments: [],
  });
  const log = Array.from({ length: 4000 }, (_, i) =>
    `${new Date(now - (4000 - i) * 60_000).toISOString()} shard-${i % 32} p99=${(80 + ((i * 37) % 140)).toFixed(0)}ms qps=${1200 + ((i * 53) % 900)} ok`,
  ).join("\n");
  const story = (i: number) =>
    `<h2 style="font-size:20px;margin:28px 0 8px">${i + 1}. A long read, part ${i + 1}</h2>` +
    `<p style="font-size:16px;line-height:1.6">${"The archive kept growing, and every page of it was worth keeping. ".repeat(40)}</p>` +
    `<img src="https://picsum.photos/seed/tern${i}/560/300" width="560" height="300" alt="" style="max-width:100%;height:auto">`;
  const newsletter = `<!doctype html><html><body style="margin:0;font-family:Georgia,serif;color:#222"><div style="max-width:600px;margin:0 auto;padding:16px">` +
    `<h1 style="font-size:28px">The Long Weekend Edition</h1>${Array.from({ length: 120 }, (_, i) => story(i)).join("")}</div></body></html>`;
  // a newsletter with its own dark mode, as Litmus's templates and most builders' are: light colours inline, dark ones
  // in a prefers-color-scheme block, which WebKit applies whenever the phone is dark
  const ownDark = `<!doctype html><html><head><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">` +
    `<style>:root{color-scheme:light dark}@media (prefers-color-scheme: dark){.page{background:#0f1115!important}.card{background:#1a1d23!important}` +
    `.ink{color:#e6e8eb!important}.soft{color:#9aa1ab!important}.btn{background:#7c9cff!important;color:#0f1115!important}}</style></head>` +
    `<body class="page" style="margin:0;background:#eef0f3"><table class="page" role="presentation" width="100%" bgcolor="#eef0f3" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">` +
    `<table class="card" role="presentation" width="600" bgcolor="#ffffff" cellpadding="0" cellspacing="0" style="max-width:600px;border-radius:12px"><tr><td style="padding:28px 32px;font-family:-apple-system,Helvetica,Arial,sans-serif">` +
    `<p class="soft" style="margin:0 0 6px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#6b7280">Field Notes · December</p>` +
    `<h1 class="ink" style="margin:0 0 14px;font-size:26px;line-height:1.25;color:#111827">Shorter days, longer reads</h1>` +
    `<p class="ink" style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#1f2937">This month: a cabin with no signal, three books we couldn't put down, and the soup that got us through a week of rain.</p>` +
    `<p class="ink" style="margin:0 0 22px;font-size:16px;line-height:1.6;color:#1f2937">Reply to this email with yours. We read every one, and the best go in January's edition.</p>` +
    `<a class="btn" href="https://example.com/field-notes" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#2f54eb;color:#ffffff;font-weight:600;text-decoration:none">Read the edition</a>` +
    `<p class="soft" style="margin:26px 0 0;font-size:12px;line-height:1.5;color:#6b7280">You get Field Notes because you signed up at a market stall. Unsubscribe any time.</p>` +
    `</td></tr></table></td></tr></table></body></html>`;
  return [
    mail("demo-edge-owndark", personal, 0.3, ["Field Notes", "hello@fieldnotes.example"], "Shorter days, longer reads",
      "This month: a cabin with no signal, three books we couldn't put down, and the soup that got us through a week of rain.", ownDark),
    mail("demo-edge-nosubject", personal, 0.5, ["Jordan Lee", "jordan.lee@icloud.com"], "", "Sent from my iPhone. Did you see the photos I shared?"),
    mail("demo-edge-noname", work, 0.7, ["", "alerts@status.northwind.io"], "Deploy finished: search-api 2026.12.03-1", "search-api 2026.12.03-1 rolled out to all regions in 14 minutes. No errors."),
    mail("demo-edge-arabic", personal, 1.5, ["ليلى حداد", "layla.haddad@example.com"], "موعد العشاء يوم الجمعة",
      "مرحباً سام،\n\nهل ما زلنا على موعد العشاء يوم الجمعة الساعة الثامنة؟ حجزت طاولة في المطعم الذي حدثتك عنه.\n\nإلى اللقاء،\nليلى"),
    mail("demo-edge-hebrew", work, 2.2, ["נועה כהן", "noa.cohen@example.co.il"], "סיכום הפגישה: Q4 roadmap",
      "היי סאם,\n\nמצרפת את הסיכום מהפגישה של היום. ה-deadline לשקפים הוא יום חמישי ב-17:00.\n\nתודה,\nנועה"),
    mail("demo-edge-hugetext", work, 3.5, ["Monitoring", "monitoring@northwind.io"], "Nightly latency log (4,000 lines)", log),
    mail("demo-edge-hugehtml", personal, 5, ["The Long Weekend", "hello@longweekend.example"], "The Long Weekend Edition: 120 stories", "The Long Weekend Edition: 120 stories, one very long email.", newsletter),
    mail("demo-edge-longaccount", long, 0.9, ["Hiroshi Watanabe-Fitzgerald", "hiroshi@consultancy-partners-international.example"],
      "Re: Statement of work for the multi-region data residency and compliance programme, phase two (revised again)",
      "Hi Alexandra,\n\nThe revised statement of work is fine by us. Please send it over for signature.\n\nBest,\nHiroshi"),
  ];
}
