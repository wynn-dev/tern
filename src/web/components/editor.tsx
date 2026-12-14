import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { cleanPaste, signatureHtml } from "@/lib/compose";
import { composedText } from "../../server/mime";

export type Format = "bold" | "italic" | "insertUnorderedList" | "insertOrderedList";
export type Formats = Record<Format | "link", boolean>;
export const NO_FORMATS: Formats = { bold: false, italic: false, insertUnorderedList: false, insertOrderedList: false, link: false };

export type EditorHandle = {
  focus: (at?: "start" | "end") => void;
  /** Keep an exact selection while another control has focus. No text means cancel. */
  bookmark: () => (text?: string) => void;
  format: (f: Format) => void;
  /** The link the caret is in, if any, and the selection kept so a link can be set on it once its address is typed. */
  linkAt: () => { href: string; text: string; restore: () => void };
  setLink: (href: string, restore: () => void) => void;
  /** Put this signature where the old one is, if it's still as it was put there; false when it was edited or removed. */
  swapSignature: (from: string, to: string) => boolean;
};

const exec = (cmd: string, value?: string) => {
  try {
    return typeof document.execCommand === "function" && document.execCommand(cmd, false, value);
  } catch {
    return false;
  }
};

/**
 * The message body: a contentEditable that writes lines as divs, with bold, italic, links and lists, and pasted HTML
 * cut down to those (cleanPaste). React sets it up once and never re-renders what's in it; every input reports
 * the HTML and its plain text (composedText, the same the server sends) to the composer.
 */
/** Set `r` to the end of what's written: before the signature, if there is one. */
function endOfText(box: HTMLElement, r: Range) {
  const sig = box.querySelector("[data-signature]");
  const before = sig?.previousElementSibling?.previousElementSibling ?? null;
  const last = sig ? before : box.lastElementChild;
  if (last) r.selectNodeContents(last);
  else r.selectNodeContents(box);
  r.collapse(false);
}

export function editorSelection(box: HTMLElement) {
  const selection = document.getSelection();
  const current = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if (!current || !box.contains(current.commonAncestorContainer)) return;
  const range = current.cloneRange();
  const backwards = !range.collapsed && selection!.anchorNode === range.endContainer && selection!.anchorOffset === range.endOffset;
  return () => {
    if (!box.isConnected || !box.contains(range.commonAncestorContainer)) return;
    const target = document.getSelection();
    if (backwards) target?.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
    else target?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    return range;
  };
}

export const Editor = forwardRef<
  EditorHandle,
  {
    initialHtml: string;
    /** What it holds now; `typed` is false for the report it makes as it opens, which isn't an edit. */
    onChange: (html: string, text: string, typed: boolean) => void;
    onFiles: (files: File[]) => void;
    onFormats: (f: Formats) => void;
    onLinkKey: () => void;
    placeholder: string;
  }
>(function Editor({ initialHtml, onChange, onFiles, onFormats, onLinkKey, placeholder }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const lastSelection = useRef<ReturnType<typeof editorSelection>>(undefined);
  const empty = useRef<HTMLSpanElement>(null);

  const report = (typed = true) => {
    const box = el.current!;
    const html = box.innerHTML;
    const text = composedText(html);
    // the placeholder shows while nothing's written above the signature
    const sig = box.querySelector("[data-signature]")?.textContent ?? "";
    const own = (box.textContent ?? "").replace(sig, "").trim();
    if (empty.current) empty.current.hidden = !!own || !!box.querySelector("li, a");
    onChange(html, text, typed);
  };

  useLayoutEffect(() => {
    el.current!.innerHTML = initialHtml;
    exec("defaultParagraphSeparator", "div");
    report(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // the toolbar's buttons light up for what the caret is in
  useEffect(() => {
    const onSel = () => {
      const s = getSelection();
      const box = el.current;
      if (!box || !s?.anchorNode || !box.contains(s.anchorNode)) return;
      const q = (c: Format) => {
        try {
          return document.queryCommandState?.(c) ?? false;
        } catch {
          return false;
        }
      };
      const at = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode.parentElement;
      onFormats({
        bold: q("bold"), italic: q("italic"), insertUnorderedList: q("insertUnorderedList"), insertOrderedList: q("insertOrderedList"),
        link: !!at?.closest("a") && box.contains(at.closest("a")),
      });
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [onFormats]);

  useImperativeHandle(ref, () => ({
    focus: (at = "start") => {
      const box = el.current;
      if (!box) return;
      box.focus();
      const s = getSelection();
      if (!s) return;
      const r = document.createRange();
      const first = box.firstElementChild;
      if (at === "start" && first) r.setStart(first, 0);
      else endOfText(box, r);
      s.removeAllRanges();
      s.addRange(r);
    },
    bookmark: () => {
      const box = el.current!;
      const restore = editorSelection(box) ?? lastSelection.current;
      return (text) => {
        if (el.current !== box) return;
        box.focus({ preventScroll: true });
        const sel = getSelection();
        if (!sel) return;
        const range = restore ? restore() : document.createRange();
        if (!range) return;
        if (!restore) {
          endOfText(box, range);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (!text) return;
        // Like paste: one native Undo, no rich HTML, keep the signature and surrounding formatting.
        if (!exec("insertText", text)) {
          range.deleteContents();
          const node = document.createTextNode(text);
          range.insertNode(node);
          sel.collapse(node, text.length);
        }
        report();
      };
    },
    format: (f) => {
      el.current?.focus();
      exec(f);
      report();
    },
    linkAt: () => {
      const s = getSelection();
      const range = s?.rangeCount ? s.getRangeAt(0).cloneRange() : null;
      const node = range?.startContainer;
      const a = (node instanceof Element ? node : node?.parentElement)?.closest("a");
      const inside = !!a && !!el.current?.contains(a);
      return {
        href: inside ? (a!.getAttribute("href") ?? "") : "",
        text: inside ? (a!.textContent ?? "") : (range?.toString() ?? ""),
        restore: () => {
          el.current?.focus();
          const sel = getSelection();
          if (!sel) return;
          sel.removeAllRanges();
          if (inside) {
            const r = document.createRange();
            r.selectNodeContents(a!);
            sel.addRange(r);
          } else if (range && el.current?.contains(range.startContainer)) sel.addRange(range);
          else if (el.current) {
            // the caret was elsewhere (To, Subject): the link goes at the end of what's written
            const r = document.createRange();
            endOfText(el.current, r);
            sel.addRange(r);
          }
        },
      };
    },
    setLink: (href, restore) => {
      restore();
      const s = getSelection();
      if (!href) exec("unlink");
      else if (s && !s.isCollapsed) exec("createLink", href);
      else exec("insertHTML", `<a href="${href.replace(/"/g, "&quot;")}">${href.replace(/^(mailto:|https?:\/\/)/, "").replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>&nbsp;`);
      report();
    },
    swapSignature: (from, to) => {
      const box = el.current;
      if (!box) return false;
      const sig = box.querySelector("[data-signature]");
      const was = signatureHtml(from);
      if (sig ? sig.outerHTML !== was.replace(/^<div><br><\/div>/, "") : !!from.trim()) return false;
      // the blank line before it goes with it
      if (sig) {
        const gap = sig.previousElementSibling;
        if (gap?.outerHTML === "<div><br></div>") gap.remove();
        sig.remove();
      }
      if (to.trim()) box.insertAdjacentHTML("beforeend", signatureHtml(to));
      report();
      return true;
    },
  }));

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === "k") {
      // in the text it's a link, not the command palette
      e.preventDefault();
      e.stopPropagation();
      onLinkKey();
    } else if (mod && e.shiftKey && (e.key === "7" || e.key === "&" || e.code === "Digit7")) {
      e.preventDefault();
      exec("insertOrderedList");
      report();
    } else if (mod && e.shiftKey && (e.key === "8" || e.key === "*" || e.code === "Digit8")) {
      e.preventDefault();
      exec("insertUnorderedList");
      report();
    } else if (e.key === " " && !mod) {
      // "- ", "* " or "1. " at the start of a line starts a list
      const s = getSelection();
      if (!s?.isCollapsed || !s.anchorNode || s.anchorNode.nodeType !== 3) return;
      const before = (s.anchorNode.textContent ?? "").slice(0, s.anchorOffset);
      const block = s.anchorNode.parentElement;
      if (!block || block.closest("li") || block.firstChild !== s.anchorNode) return;
      const list = before === "-" || before === "*" ? "insertUnorderedList" : before === "1." ? "insertOrderedList" : null;
      if (!list) return;
      e.preventDefault();
      const r = document.createRange();
      r.setStart(s.anchorNode, 0);
      r.setEnd(s.anchorNode, s.anchorOffset);
      s.removeAllRanges();
      s.addRange(r);
      exec("delete");
      exec(list);
      report();
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      onFiles(files);
      return;
    }
    const html = e.clipboardData.getData("text/html");
    e.preventDefault();
    if (html) exec("insertHTML", cleanPaste(html));
    else exec("insertText", e.clipboardData.getData("text/plain"));
    report();
  };

  return (
    <div className="relative">
      <span ref={empty} aria-hidden className="pointer-events-none absolute top-3 left-4 text-[15px] leading-relaxed text-muted-foreground/70 select-none">
        {placeholder}
      </span>
      <div
        ref={el}
        role="textbox"
        aria-multiline="true"
        aria-label="Message"
        contentEditable
        suppressContentEditableWarning
        spellCheck
        onInput={() => report()}
        onBlur={(event) => { lastSelection.current = editorSelection(event.currentTarget) ?? lastSelection.current; }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        // files dropped on the text are the composer's to attach, not the editor's to inline
        onDrop={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
        className="composer-body min-h-28 px-4 py-3 text-[15px] leading-relaxed outline-none"
      />
    </div>
  );
});
