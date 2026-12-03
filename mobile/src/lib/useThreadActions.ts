import { router } from "expo-router";
import { act, useThread } from "./client";
import type { Selected } from "./ui";

/** The open thread's actions, for the reader's toolbar (bottom when folded, the header when unfolded). */
export function useThreadActions(sel: Selected | null) {
  const q = useThread(sel?.account, sel?.thread);
  const t = q.data?.thread;
  const run = (a: Parameters<typeof act>[2]) => sel && void act(sel.account, sel.thread, a);
  const compose = (mode: "reply" | "replyAll" | "forward") =>
    sel && router.push({ pathname: "/compose", params: { mode, account: sel.account, thread: sel.thread } });
  return {
    ready: !!t,
    starred: !!t?.starred,
    unread: !!t?.unread,
    inInbox: !!t?.in_inbox,
    inTrash: !!t?.in_trash,
    inSpam: !!t?.in_spam,
    archive: () => run(t?.in_inbox ? "archive" : "inbox"),
    trash: () => run(t?.in_trash ? "untrash" : "trash"),
    star: () => run(t?.starred ? "unstar" : "star"),
    unreadToggle: () => run(t?.unread ? "read" : "unread"),
    spam: () => run(t?.in_spam ? "notspam" : "spam"),
    reply: () => compose("reply"),
    replyAll: () => compose("replyAll"),
    forward: () => compose("forward"),
  };
}
