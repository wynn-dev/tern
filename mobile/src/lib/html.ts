/**
 * An HTML mail, made into a page the reader's WebView shows safely, as the web app does in its sandboxed iframe:
 * no scripts, nothing fetched unless you asked for remote images (which defeats tracking pixels), links handled
 * by the app. The app's own script (the height, links) is injected by the WebView, outside the page's CSP.
 */

/** Does the mail load anything from the network (images, CSS backgrounds)? Then the reader offers to load it. */
export function hasRemoteContent(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html) || /\bbackground\s*=\s*["']?\s*https?:/i.test(html);
}

/** Mail with its own design (backgrounds, layout tables) keeps a light page; plain mail follows the phone's dark mode. */
export function isDesigned(html: string): boolean {
  return /\bbgcolor\s*=|background(-color)?\s*:\s*(?!transparent|none|inherit)[^;"']+|<table\b[^>]*\bwidth\s*=\s*["']?[4-9]\d\d/i.test(html);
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

export function mailDocument(html: string, opts: { remote: boolean; dark: boolean }): string {
  const designed = isDesigned(html);
  const scheme = designed ? "light" : opts.dark ? "dark" : "light";
  const fg = scheme === "dark" ? "#f2f2f7" : "#1c1c1e";
  const link = scheme === "dark" ? "#64a8ff" : "#0a66d8";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp(opts.remote)}">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4">
<meta name="color-scheme" content="${scheme}">
<style>
html,body{margin:0;padding:0;background:transparent;-webkit-text-size-adjust:100%;}
body{font:16px/1.45 -apple-system,system-ui,sans-serif;color:${fg};overflow-wrap:anywhere;word-break:normal;}
#tern-mail{padding:0;${designed ? "background:#fff;border-radius:12px;padding:8px 0;" : ""}}
a{color:${link};}
img{max-width:100%;height:auto;}
blockquote{margin:0 0 0 .5em;padding-left:.8em;border-left:2px solid ${scheme === "dark" ? "#48484a" : "#d1d1d6"};color:${scheme === "dark" ? "#aeaeb2" : "#636366"};}
pre{white-space:pre-wrap;}
table{max-width:100%;}
</style></head><body><div id="tern-mail">${sanitize(html)}</div></body></html>`;
}

/**
 * Injected after the page loads: tells the app the page's height as it changes, and fits mail laid out wider
 * than the phone (600 px newsletters) by scaling it down, as Mail does, rather than scrolling sideways.
 */
export const MEASURE_SCRIPT = `(function(){
  var root=document.getElementById('tern-mail');
  function fit(){
    root.style.zoom='';
    var w=document.documentElement.clientWidth, sw=root.scrollWidth;
    if(sw>w+2){root.style.zoom=String(w/sw);}
  }
  function post(){
    var h=Math.ceil(root.getBoundingClientRect().height*(parseFloat(root.style.zoom)||1));
    window.ReactNativeWebView.postMessage(JSON.stringify({height:h}));
  }
  function update(){fit();post();}
  update();
  new ResizeObserver(post).observe(root);
  Array.prototype.forEach.call(document.images,function(i){i.addEventListener('load',update);i.addEventListener('error',post);});
  window.addEventListener('resize',update);
})(); true;`;
