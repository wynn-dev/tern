/**
 * An HTML mail, made into a page the reader's WebView shows safely, as the web app does in its sandboxed iframe:
 * no scripts, nothing fetched unless you asked for remote images (which defeats tracking pixels), links handled
 * by the app. The app's own script (the height, links) is injected by the WebView, outside the page's CSP.
 */

/** Does the mail load anything from the network (images, CSS backgrounds)? Then the reader offers to load it. */
export function hasRemoteContent(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html) || /\bbackground\s*=\s*["']?\s*https?:/i.test(html);
}

/**
 * Mail with its own design (a page colour, a fixed-width layout) keeps a light page; plain mail follows the phone's
 * dark mode. A coloured table cell or highlighted word in a written mail (Outlook's header rows) doesn't make it designed.
 */
export function isDesigned(html: string): boolean {
  return (
    /<(body|table|center)\b[^>]*\bbgcolor\s*=/i.test(html) ||
    /<body\b[^>]*\bstyle\s*=\s*["'][^"']*\bbackground(-color)?\s*:\s*(?!transparent|none|inherit)/i.test(html) ||
    /<style\b[^>]*>(?:[^<]*[\s,}])?body\s*\{[^}]*\bbackground(-color)?\s*:\s*(?!transparent|none|inherit)/i.test(html) ||
    /<table\b[^>]*\bwidth\s*=\s*["']?[4-9]\d\d\b(?!%)/i.test(html)
  );
}

/**
 * Does the mail bring its own dark mode: a `prefers-color-scheme: dark` style, or a colour scheme (its `color-scheme`
 * meta or property) that names dark? WebKit applies a mail's dark styles whenever the phone is dark, whatever the page
 * says, so a designed mail with them kept on Tern's light card had its own light text on white, or Tern's dark text on
 * its own dark page. Such a mail is shown dark, in its own colours, as Mail shows it.
 */
export function bringsOwnDark(html: string): boolean {
  return (
    /prefers-color-scheme\s*:\s*dark/i.test(html) ||
    /<meta\b(?=[^>]*\bname\s*=\s*["']?(?:supported-)?color-schemes?\b)[^>]*\bcontent\s*=\s*["'][^"']*\bdark/i.test(html) ||
    /(?:^|[\s;{"'])(?:supported-)?color-schemes?\s*:\s*[^;}"'<]*\bdark/i.test(html)
  );
}

/** Where a reply's quoted history starts, as each client marks it: Gmail, Apple Mail and Thunderbird, Outlook, Yahoo, Proton. */
const QUOTE_START = [
  /<div\b[^>]*\bclass\s*=\s*["']?[^"'>]*\bgmail_quote\b/i,
  /<blockquote\b[^>]*\btype\s*=\s*["']?cite\b/i,
  /<div\b[^>]*\bid\s*=\s*["']?(appendonsend|divRplyFwdMsg)\b/i,
  /<div\b[^>]*\bclass\s*=\s*["']?[^"'>]*\b(yahoo_quoted|protonmail_quote)\b/i,
];

const visibleText = (html: string) =>
  html
    .replace(/<(style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|\s/g, "");

/**
 * A reply's own words and the history quoted below them, as Mail folds it: the quote is what follows the first mark
 * a mail client leaves, when there's something written above it. A forward's message isn't history (it's what was
 * sent), nor is a quote answered inline, with writing after it.
 */
export function splitQuote(html: string): { body: string; quote: boolean } {
  let at = -1;
  for (const re of QUOTE_START) {
    const m = re.exec(html);
    if (m && (at < 0 || m.index < at)) at = m.index;
  }
  if (at < 0) return { body: html, quote: false };
  let body = html.slice(0, at);
  const rest = html.slice(at);
  if (!visibleText(body)) return { body: html, quote: false };
  const lead = rest.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").trimStart().slice(0, 80);
  if (/^(-{3,}\s*Forwarded message|Begin forwarded message)/i.test(lead)) return { body: html, quote: false };
  const after = rest.lastIndexOf("</blockquote");
  if (after >= 0 && visibleText(rest.slice(after)).length > 0) return { body: html, quote: false };
  // what Outlook puts between the reply and the original, and the blank lines before the quote
  body = body.replace(/(?:<hr\b[^>]*>|<br\s*\/?>|<div>\s*(?:<br\s*\/?>)?\s*<\/div>|&nbsp;|\s)+$/i, "");
  return { body, quote: true };
}
/** A colour from a mail's attribute, only if it looks like one (it goes into a style). */
const colour = (v: string | undefined) => (v && /^[#\w(),.%\s-]{1,40}$/.test(v.trim()) ? v.trim() : undefined);

/**
 * A mail is a page of its own, with its own <html>, <head> and <body>. Put inside the reader's page, the browser
 * merges those tags into the page's own: a mail's page colour (`<body bgcolor>`, a `body {}` rule) painted the whole
 * WebView, out to its square corners, around the rounded card. Its body becomes a box inside the card instead, its
 * stylesheet's `body` rules aimed at that box, and its page colour is the card's (`page`).
 */
export function unwrapDocument(html: string): { html: string; page?: string } {
  let page: string | undefined;
  let out = html.replace(/<!doctype[^>]*>/gi, "").replace(/<\/?(html|head)\b[^>]*>/gi, "");
  let opened = false;
  out = out.replace(/<body\b([^>]*)>/gi, (_, attrs: string) => {
    if (opened) return "";
    opened = true;
    let style = "";
    const kept: string[] = [];
    for (const [, name, raw = ""] of attrs.matchAll(/([\w:-]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
      const value = raw.replace(/^["']|["']$/g, "");
      const n = name.toLowerCase();
      if (n === "bgcolor" && colour(value)) {
        page = colour(value);
        style = `background-color:${page};${style}`;
      } else if (n === "text" && colour(value)) style += `color:${colour(value)};`;
      else if (n === "style") {
        style += value.replace(/"/g, "'").replace(/;?\s*$/, ";");
        const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(value)?.[1];
        if (colour(bg) && !/^(transparent|none|inherit|initial)$/i.test(colour(bg)!)) page = colour(bg);
      } else if (/^(class|dir|lang)$/.test(n)) kept.push(` ${n}="${value.replace(/"/g, "")}"`);
    }
    return `<div id="tern-body"${kept.join("")}${style ? ` style="${style}"` : ""}>`;
  });
  out = out.replace(/<\/body\s*>/gi, "");
  // `body {…}`, `body .x`, `@media … { body …`: not `tbody`, a `.body` class or `#body`
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_, a: string, css: string, b: string) => a + css.replace(/(^|[\s,{}>+~(])body(?![\w-])/g, "$1#tern-body") + b);
  return { html: opened ? `${out}</div>` : `<div id="tern-body">${out}</div>`, page };
}

/**
 * With no initial scale, WebKit fits a page laid out `width` wide to the screen; pinching goes from there. The full
 * page's own padding (`pad`, each side) is added, or its right-hand edge was cut off by that much.
 */
const viewport = (o: { full?: boolean; width?: number }, pad: number) =>
  !o.full
    ? "width=device-width, initial-scale=1, maximum-scale=4"
    : o.width && o.width > 0
      ? `width=${Math.ceil(o.width + 2 * pad)}, minimum-scale=0.25, maximum-scale=5`
      : "width=device-width, initial-scale=1, minimum-scale=0.25, maximum-scale=5";

/** A designed mail's page colour, as its card takes it, for the placeholder shown while it draws. */
export function pageOf(html: string): string | undefined {
  const m = /<body\b([^>]*)>/i.exec(html);
  if (!m) return undefined;
  let page: string | undefined;
  for (const [, name, raw = ""] of m[1].matchAll(/([\w:-]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
    const value = raw.replace(/^["']|["']$/g, "");
    const n = name.toLowerCase();
    if (n === "bgcolor" && colour(value)) page = colour(value);
    else if (n === "style") {
      const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(value)?.[1];
      if (colour(bg) && !/^(transparent|none|inherit|initial)$/i.test(colour(bg)!)) page = colour(bg);
    }
  }
  return page;
}

const csp = (remote: boolean) =>
  [
    "default-src 'none'",
    `img-src data: cid:${remote ? " https: http:" : ""}`,
    `style-src 'unsafe-inline'${remote ? " https: http:" : ""}`,
    `font-src data:${remote ? " https: http:" : ""}`,
    "script-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");

/** Strips what must never run or load from a mail before it is put in the page (the CSP stops it too). */
export function sanitize(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(iframe|object|embed|frame|frameset|meta|base|link)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*/gi, "$1=$2#");
}

/**
 * The page a mail is shown in. `scale` is Dynamic Type's, for written mail's text (the mail's own sizes stay as
 * written, as in Mail). A designed mail keeps its own type whole: it's laid out to a width and scaled to fit, and its
 * unsized words (a button's, a footer's) growing among its sized ones broke its layout; pinched, it opens at its own
 * size to read.
 * Written mail is dark in dark mode, its near-black inline colours lifted by the script (`data-dark`); designed mail
 * keeps its light page and is scaled to fit (`data-designed`), where a written mail's wide table scrolls on its own;
 * one with a dark mode of its own goes dark in it (`data-own-dark`).
 * `full` is the page a mail scaled to fit is read on at its own size: never scaled, its page colour edge to edge,
 * panned and pinched like a web page (`data-full`). `width`, the mail's own width there, opens it fitted to the
 * screen, as Safari opens a wide page, rather than at 100% with its right-hand side off screen.
 * Each paragraph of a written mail reads the way its own words do, as in Mail: Arabic or Hebrew from the right, even
 * in a mail marked left to right; a designed mail keeps the directions it sets.
 */
export function mailDocument(html: string, opts: { remote: boolean; dark: boolean; scale?: number; designed?: boolean; ownDark?: boolean; full?: boolean; width?: number }): string {
  const designed = opts.designed ?? isDesigned(html);
  // a designed mail with a dark mode of its own is shown in it (bringsOwnDark): dark, its page its own dark colour,
  // which the script reads once its styles apply (light until then would flash)
  const ownDark = designed && opts.dark && (opts.ownDark ?? bringsOwnDark(html));
  const scheme = designed && !ownDark ? "light" : opts.dark ? "dark" : "light";
  const fg = scheme === "dark" ? "#f2f2f7" : "#1c1c1e";
  const link = scheme === "dark" ? "#64a8ff" : "#0a66d8";
  const size = designed ? 16 : Math.round(16 * Math.min(Math.max(opts.scale ?? 1, 0.8), 3.2) * 10) / 10;
  const mail = unwrapDocument(sanitize(html));
  const page = designed && !ownDark ? (mail.page ?? "#fff") : "transparent";
  const pad = designed ? 12 : 16;
  const card = opts.full
    ? `padding:${pad}px;`
    : designed
      ? `background:${page};border-radius:12px;padding:${opts.dark ? "12px" : "8px 0"};`
      : "";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp(opts.remote)}">
<meta name="viewport" content="${viewport(opts, pad)}">
<meta name="color-scheme" content="${scheme}">
<style>
html,body{margin:0;padding:0;background:${opts.full ? page : "transparent"}!important;-webkit-text-size-adjust:100%;}
body{font:${size}px/1.45 -apple-system,system-ui,sans-serif;color:${fg};overflow-wrap:break-word;word-break:normal;}
#tern-mail{padding:0;${card}}
a{color:${link};}
img{max-width:100%;height:auto;}
blockquote{margin:0 0 0 .5em;padding-left:.8em;border-left:2px solid ${scheme === "dark" ? "#48484a" : "#d1d1d6"};color:${scheme === "dark" ? "#aeaeb2" : "#636366"};}
pre{white-space:pre-wrap;}
${designed ? "" : "#tern-mail,#tern-mail :is(p,div,li,blockquote,pre,h1,h2,h3,h4,h5,h6,td){unicode-bidi:plaintext;}"}
${opts.full ? "" : designed ? "table{max-width:100%;}" : ".tern-wide{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%;}"}
</style></head><body><div id="tern-mail"${designed ? " data-designed" : ""}${scheme === "dark" ? " data-dark" : ""}${ownDark ? " data-own-dark" : ""}${opts.full ? " data-full" : ""}>${mail.html}</div></body></html>`;
}

/**
 * The page an SVG attachment is shown on: scaled to fit and centred on a white sheet of its own size, as Quick Look
 * shows one, pinch to zoom. In an <img> an SVG is only drawn (its own scripts and links never run); the page's one
 * script sizes it, and it comes as a data URL, so the page needs no file access.
 */
export function drawingDocument(base64: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=8">
<style>
html,body{margin:0;height:100%;background:transparent;}
body{display:flex;align-items:center;justify-content:center;}
img{display:block;max-width:calc(100% - 32px);max-height:calc(100% - 32px);object-fit:contain;background:#fff;border-radius:6px;}
</style></head><body><img id="d" alt="" src="data:image/svg+xml;base64,${base64.replace(/[^A-Za-z0-9+/=]/g, "")}">
<script>(function(){var d=document.getElementById('d');function f(){var w=innerWidth-32,h=innerHeight-32,nw=d.naturalWidth||w,nh=d.naturalHeight||h,r=Math.min(w/nw,h/nh);d.style.width=nw*r+'px';d.style.height=nh*r+'px';}d.onload=f;addEventListener('resize',f);if(d.complete)f();})();</script>
</body></html>`;
}

/**
 * Injected after the page loads: tells the app the page's height as it changes, and fits mail laid out wider
 * than the phone (600 px newsletters) by scaling it down, as Mail does, rather than scrolling sideways. A written
 * mail's table too wide for the phone scrolls sideways by itself instead, so the words around it stay their size.
 * In dark mode, text the mail coloured too dark to read on the dark page (Outlook's #1F1F1F, a navy signature) gets
 * the same hue, lightened, unless it sits on a background of its own.
 */
export const MEASURE_SCRIPT = `(function(){
  var root=document.getElementById('tern-mail');
  function rgb(s){var m=/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?/.exec(s);return m?[+m[1],+m[2],+m[3],m[4]===undefined?1:+m[4]]:null;}
  function lum(c){var a=c.slice(0,3).map(function(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);});return 0.2126*a[0]+0.7152*a[1]+0.0722*a[2];}
  function hsl(c){var r=c[0]/255,g=c[1]/255,b=c[2]/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2,h=0,s=0,d=mx-mn;
    if(d){s=l>0.5?d/(2-mx-mn):d/(mx+mn);h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h*=60;}return [h,s,l];}
  function rgbOf(h,s,l){var k=function(n){return (n+h/30)%12;},a=s*Math.min(l,1-l),f=function(n){return 255*(l-a*Math.max(-1,Math.min(k(n)-3,9-k(n),1)));};return [f(0),f(8),f(4)];}
  function lifted(c){var x=hsl(c),l=Math.max(1-x[2],0.62);
    while(l<0.95&&lum(rgbOf(x[0],x[1],l))<0.3)l+=0.05;
    return 'hsl('+x[0].toFixed(0)+','+(x[1]*100).toFixed(0)+'%,'+(Math.min(l,0.95)*100).toFixed(0)+'%)';}
  function adapt(el,painted){
    var cs=getComputedStyle(el),b=rgb(cs.backgroundColor);
    if(b&&b[3]>0.5&&el!==root)painted=true;
    if(!painted){var c=rgb(cs.color);if(c&&lum(c)<0.18)el.style.setProperty('color',lifted(c),'important');}
    for(var k=el.firstElementChild;k;k=k.nextElementSibling)adapt(k,painted);
  }
  // a designed mail's page colour is its card's: the body's, or that of the box that wraps the whole mail (a
  // newsletter's outer 100% table), else the mail's grey page sat square-cornered inside the white rounded card
  var full=root.hasAttribute('data-full');
  function pageColour(){
    var el=document.getElementById('tern-body');
    while(el){
      var c=getComputedStyle(el).backgroundColor,v=rgb(c);
      if(v&&v[3]>0.5)return c;
      var k=el.firstElementChild;
      while(k&&!k.offsetHeight)k=k.nextElementSibling;
      // only a box as wide as the mail and nearly as tall: not a coloured header bar
      if(!k||k.offsetWidth<el.clientWidth-2||k.offsetHeight<el.scrollHeight*0.9)return null;
      el=k;
    }
    return null;
  }
  var page=root.hasAttribute('data-designed')&&pageColour();
  if(page){
    if(full)document.documentElement.style.setProperty('background',page,'important');
    else root.style.backgroundColor=page;
  }
  // a mail whose dark styles left its page light (they only swap a logo): dark ink on it, as on a light card; else
  // near-black text on the dark page is lifted
  var p=page&&rgb(page);
  if(root.hasAttribute('data-own-dark')&&p&&p[3]>0.5&&lum(p)>0.4)root.style.setProperty('color','#1c1c1e');
  else if(root.hasAttribute('data-dark'))adapt(root,false);
  function widen(){
    var w=document.documentElement.clientWidth;
    Array.prototype.forEach.call(root.querySelectorAll('table'),function(t){
      if(t.parentElement.closest('table')||t.parentElement.classList.contains('tern-wide')||t.offsetWidth<=w+2)return;
      var box=document.createElement('div');box.className='tern-wide';t.parentNode.insertBefore(box,t);box.appendChild(t);
    });
  }
  function fit(){
    // read at its own size: nothing is scaled or wrapped
    if(full)return;
    if(!root.hasAttribute('data-designed'))widen();
    root.style.zoom='';
    var w=document.documentElement.clientWidth, sw=root.scrollWidth;
    // WebKit's scrollWidth leaves out the right padding of a box its content overflows: without it, a wide
    // newsletter zoomed to fit ran up against the card's right edge
    if(sw>root.clientWidth)sw+=parseFloat(getComputedStyle(root).paddingRight)||0;
    if(sw>w+2){root.style.zoom=String(w/sw);}
  }
  // the body holds the mail at the size it shows, zoomed or not (WebKit's own rect for the zoomed mail is zoomed
  // already: scaling it again cut a fitted newsletter off at half its height)
  function post(){
    var h=Math.ceil(document.body.getBoundingClientRect().height);
    if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify({height:h,zoom:parseFloat(root.style.zoom)||1}));
  }
  // pinching a mail scaled to fit opens it at its own size (the app's full page), as its words are too small to read;
  // the reader can't zoom one message in place, in a page that doesn't scroll
  var pinched=false;
  function fitted(){return !full&&(parseFloat(root.style.zoom)||1)<0.98;}
  document.addEventListener('gesturestart',function(e){if(fitted())e.preventDefault();});
  document.addEventListener('gesturechange',function(e){
    if(!fitted())return;
    e.preventDefault();
    if(!pinched&&e.scale>1.12&&window.ReactNativeWebView){pinched=true;window.ReactNativeWebView.postMessage(JSON.stringify({pinch:true}));}
  });
  document.addEventListener('gestureend',function(){pinched=false;});
  function update(){fit();post();}
  update();
  var ro=new ResizeObserver(post);ro.observe(root);ro.observe(document.body);
  Array.prototype.forEach.call(document.images,function(i){i.addEventListener('load',update);i.addEventListener('error',post);});
  window.addEventListener('resize',update);
})(); true;`;
