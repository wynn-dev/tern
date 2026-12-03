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

  return { messages, ai };
}

/**
 * The demo's attachments, made up on the spot: a one-page PDF naming the file, or a picture for an image. Other kinds
 * have nothing behind them, as a file Gmail can't fetch, so the phone's error state shows too.
 */
export function demoAttachment(name: string, type: string): { body: string | Uint8Array<ArrayBuffer>; type: string } | null {
  if (type === "application/pdf") return { body: onePagePdf(name.replace(/\.pdf$/i, "")), type };
  // a real PNG: a phone opens a file by its name, so SVG text in a .png or .jpg shows as a broken image
  if (type.startsWith("image/")) return { body: gradientPng(600, 400), type: "image/png" };
  return null;
}

/** A warm diagonal gradient, written as an uncompressed-filter RGB PNG. */
function gradientPng(w: number, h: number): Uint8Array<ArrayBuffer> {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = Math.round(233 - 191 * t);
      raw[o + 1] = Math.round(196 - 39 * t);
      raw[o + 2] = Math.round(106 + 37 * t);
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

function crc32(b: Buffer): number {
  let c = ~0;
  for (const byte of b) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function onePagePdf(title: string): string {
  const text = (s: string) => s.replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7e]/g, "-");
  const stream = `BT /F1 28 Tf 72 720 Td (${text(title)}) Tj /F1 14 Tf 0 -40 Td (A demo attachment from Tern.) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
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
