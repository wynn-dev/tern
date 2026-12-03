/**
 * The menus an address opens: on a name in a message's details or an event's guests, and on a recipient's chip in the
 * composer. Kept apart from the sheet that shows them so their order and wording are tested.
 */

export type SheetOption<Id extends string> = { id: Id; label: string };
export type Sheet<Id extends string> = { title: string; message?: string; options: SheetOption<Id>[] };

/** Titled with the name, the address under it; or the address alone when there's no other name. */
function titled(name: string | null | undefined, email: string) {
  const n = name?.trim();
  return n && n.toLowerCase() !== email.toLowerCase() ? { title: n, message: email } : { title: email };
}

/** A name a message or an event shows: write to it, or copy its address, as Mail's menu on a name. */
export function addressSheet(p: { name?: string | null; email: string }): Sheet<"write" | "copy" | "cancel"> {
  return {
    ...titled(p.name, p.email),
    options: [
      { id: "write", label: "New Message" },
      { id: "copy", label: "Copy Address" },
      { id: "cancel", label: "Cancel" },
    ],
  };
}

export type Line = "to" | "cc" | "bcc";
const LINE = { to: "To", cc: "Cc", bcc: "Bcc" } as const;

/**
 * A recipient's chip, held and let go: copy its address (not for text that isn't one), move it to another line, or
 * remove it. Remove is the one that destroys, so it goes last before Cancel, in red.
 */
export function chipSheet(p: { name: string; email: string | null; moves: Line[] }) {
  const options: SheetOption<"copy" | Line | "remove" | "cancel">[] = [
    ...(p.email ? [{ id: "copy" as const, label: "Copy Address" }] : []),
    ...p.moves.map((w) => ({ id: w, label: `Move to ${LINE[w]}` })),
    { id: "remove", label: "Remove" },
    { id: "cancel", label: "Cancel" },
  ];
  return {
    ...(p.email ? titled(p.name, p.email) : { title: p.name }),
    options,
    destructive: options.length - 2,
    cancel: options.length - 1,
  };
}
