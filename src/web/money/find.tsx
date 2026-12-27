import { Command } from "cmdk";
import { CalendarIcon, MailIcon, SearchIcon, WalletIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { threadKey } from "@/lib/api";
import { dayLabel, eventKey, fromIsoDay, useCal, whenText } from "@/lib/calendar";
import { useStore } from "@/lib/store";
import { type Access, type LocalHits, type Scope, type Transaction, searchLocal, searchMoney, unavailable } from "./client";

const labels = { all: "All", mail: "Mail", calendar: "Calendar", money: "Money" };
const notice = { unavailable: "Money is unavailable", unlinked: "Money needs owner approval", revoked: "Money access ended" };

const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" });
const timeZone = (date: number) => zone.formatToParts(date).find((p) => p.type === "timeZoneName")?.value;

function amount(t: Transaction) {
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency: t.currency, currencyDisplay: "code", signDisplay: "exceptZero" });
  return format.format(t.amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

type Props = {
  /** Already typed in when Find opens. */
  initial?: string;
  access: Access | null;
  account: string | null;
  close: () => void;
  showMoney: () => void;
  leave: (select: () => void) => void;
  open: (id: number, context: string) => void;
  deny: (next: Access) => void;
};

export function Find({ initial = "", access, close, showMoney, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initial);
  const [scope, setScope] = useState<Scope | "all">("all");
  const linked = access?.state === "linked";
  const wasLinked = useRef(linked);
  useLayoutEffect(() => {
    if (wasLinked.current && !linked) {
      setQuery("");
      setScope("all");
    }
    wasLinked.current = linked;
  }, [linked]);
  const q = query.trim();
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent onEscapeKeyDown={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()} aria-describedby={undefined} className="top-[16%] -translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[600px]" onKeyDown={(e) => e.stopPropagation()}>
        <DialogTitle className="sr-only">Find in Tern</DialogTitle>
        <Command loop shouldFilter={false} label="Find in Tern">
          <div className="flex items-center gap-2.5 px-4 pr-12">
            <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
            <Command.Input ref={input} value={query} onValueChange={setQuery} maxLength={200} autoComplete="off" spellCheck={false} autoCapitalize="off"
              placeholder={scope === "all" ? "Find in Mail, Calendar and Money…" : `Find in ${labels[scope]}…`}
              className="h-13 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" />
          </div>
          <div role="group" aria-label="Search in" className="flex gap-1 px-3 pb-2">
            {(["all", "mail", "calendar", "money"] as const).map((s) => (
              <button key={s} aria-pressed={s === scope} onClick={() => {
                if (scope !== s) setQuery("");
                setScope(s);
                input.current?.focus();
              }}
                onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation(); }}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand aria-pressed:bg-selected aria-pressed:text-foreground">
                {labels[s]}
              </button>
            ))}
          </div>
          {(scope === "all" || scope === "calendar") && <p className="px-4 pt-1 text-[11px] text-muted-foreground">Shown calendars · past 30 days to next 365 days · nearest 10</p>}
          <Command.List className="scroll-thin max-h-[52vh] overflow-y-auto p-1.5 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:flex [&_[cmdk-item]]:cursor-default [&_[cmdk-item]]:items-center [&_[cmdk-item]]:gap-3 [&_[cmdk-item]]:rounded-md [&_[cmdk-item]]:px-3 [&_[cmdk-item]]:py-2 [&_[cmdk-item]]:text-[13px] [&_[cmdk-item]_svg]:size-4 [&_[cmdk-item]_svg]:shrink-0 [&_[cmdk-item]_svg]:text-muted-foreground [&_[cmdk-item][data-selected=true]]:bg-accent">
            {q && <Results key={`${scope}:${q}`} {...props} access={access} scope={scope} q={q} />}
          </Command.List>
        </Command>
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
          <span role="status" className="mr-auto">{(scope === "all" || scope === "money") && access && access.state !== "linked" ?
            <>{notice[access.state]} · <button className="text-foreground underline underline-offset-2" onClick={showMoney}>{access.state === "unavailable" ? "Details" : "Link Money"}</button></> : "Find doesn’t save searches"}</span>
          <span>↑↓ to move · Enter to open</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Results({ access, account, deny, leave, open, scope, q }: Omit<Props, "initial" | "close" | "showMoney"> & { q: string; scope: Scope | "all" }) {
  const [local, setLocal] = useState<LocalHits | "error">({});
  const [money, setMoney] = useState<Transaction[]>();
  const context = (scope === "all" || scope === "money") && access?.state === "linked" ? access.context : null;
  useLayoutEffect(() => {
    if (scope === "money") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const hits = await searchLocal(q, scope === "all" ? ["mail", "calendar"] : [scope], account, controller.signal).catch(() => "error" as const);
      if (!controller.signal.aborted) setLocal(hits);
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scope, account, q]);
  useLayoutEffect(() => {
    if (!context) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const hits = await searchMoney(q, context, controller.signal).catch(() => unavailable);
      if (controller.signal.aborted) return;
      if (Array.isArray(hits)) setMoney(hits);
      else deny(hits);
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [context, q, deny]);

  const { mail, calendar } = local === "error" ? {} : local;
  const count = (mail?.length ?? 0) + (calendar?.length ?? 0) + (money?.length ?? 0);
  const pending = (scope !== "money" && local !== "error" && !mail && !calendar) || (context && !money) || (!access && (scope === "money" || scope === "all"));
  return (
    <>
      {!!mail?.length && <Command.Group heading="Mail">
        {mail.map((t, i) => <Command.Item key={threadKey(t)} value={`mail-${i}`} onSelect={() => leave(() => {
          useStore.setState({ view: "all", selected: threadKey(t), query: "", cursor: 0 });
        })}>
          <MailIcon /><div className="min-w-0 flex-1"><div className="truncate font-medium">{t.subject || "(no subject)"}</div>
            <div className="truncate text-xs text-muted-foreground">{t.participants.map((p) => p.name || p.email).join(", ")}</div></div>
          <span className="text-xs text-muted-foreground">{dayLabel(t.last_date)}</span>
        </Command.Item>)}
      </Command.Group>}
      {!!calendar?.length && <Command.Group heading="Calendar">
        {calendar.map((e, i) => <Command.Item key={eventKey(e)} value={`event-${i}`} onSelect={() => leave(() => {
          useCal.getState().reveal(e.all_day ? fromIsoDay(e.start_date) : e.start);
          useCal.getState().select(eventKey(e));
          useStore.getState().setView("calendar");
        })}>
          <CalendarIcon /><div className="min-w-0"><div className="truncate font-medium">{e.summary || "Busy"}</div>
            <div className="truncate text-xs text-muted-foreground">{whenText(e, true)}{!e.all_day && ` ${timeZone(e.start)}`}</div></div>
        </Command.Item>)}
      </Command.Group>}
      {context && !!money?.length && <Command.Group heading="Money">
        {money.map((t, i) => <Command.Item key={t.id} value={`money-${i}`} onSelect={() => open(t.id, context)}>
          <WalletIcon /><div className="min-w-0 flex-1"><div className="truncate font-medium">{t.title}</div>
            <div className="text-xs text-muted-foreground">{dayLabel(fromIsoDay(t.date), { month: "short", day: "numeric", year: "numeric" })}</div></div>
          <span className="font-medium tabular-nums">{amount(t)}</span>
        </Command.Item>)}
      </Command.Group>}
      <div role="status" className={count ? "sr-only" : "p-6 text-center text-[13px] text-muted-foreground"}>
        {pending ? "Looking…" : count ? `${count} results` : local === "error" ? "Couldn’t load results" : scope === "money" && !context ? "No access to Money" : "No matches"}
      </div>
    </>
  );
}
