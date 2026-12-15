import { useStore } from "./store";

type MailPlace = Pick<ReturnType<typeof useStore.getState>, "view" | "account" | "selected" | "query">;

// Where Mail was last (its folder, account, thread and search), so coming back from Calendar,
// or through Money from Calendar, lands there rather than in a fresh Inbox.
let last: MailPlace | null = null;
const record = ({ view, account, selected, query }: MailPlace) => {
  if (view !== "calendar") last = { view, account, selected, query };
};
record(useStore.getState());
useStore.subscribe(record);

/** Back to Mail's last place, or its Inbox when Mail has none. */
export function backToMail() {
  if (!last) return useStore.getState().setView("inbox");
  useStore.setState({ ...last, cursor: 0 });
}

/** A removed account takes Mail's last place with it, when that place was the account's or one of its threads. */
export function forgetMailPlace(account: string) {
  if (last && (last.account === account || last.selected?.startsWith(`${account}:`))) last = null;
}
