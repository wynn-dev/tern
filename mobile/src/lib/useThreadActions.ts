import { router } from "expo-router";
import { act, useAccounts, useKnownThread, useThread } from "./client";
import { isDraft } from "./compose";
import { offersReplyAll } from "./format";
import type { Selected } from "./ui";

/** The open thread's actions, for the reader's toolbar (bottom when folded, the header when unfolded). */
export function useThreadActions(sel: Selected | null) {
  const q = useThread(sel?.account, sel?.thread);
  // its row in the list until it loads, so Archive and Star say what they'll do from the first frame, offline too
  const t = useKnownThread(sel?.account, sel?.thread, q.data?.thread);
  const mine = useAccounts().data?.accounts.map((a) => a.email) ?? [];
  // the message Reply answers (compose's replyRecipients): the newest sent one from someone else, else your own
  const sent = q.data?.messages.filter((m) => !isDraft(m)) ?? [];
  const own = new Set(mine.map((e) => e.toLowerCase()));
  const answered = sent.findLast((m) => !own.has(m.from_email.toLowerCase())) ?? sent.at(-1);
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
    /** Reply All only where it reaches more than one person, as in Mail; offered until the thread has loaded */
    canReplyAll: answered ? offersReplyAll(answered, mine) : true,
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
