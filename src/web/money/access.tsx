import { CopyIcon, LockKeyholeIcon, WalletIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import type { Access } from "./client";

export function UnlinkButton({ confirm }: { confirm: () => void }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline" size="sm">Unlink this browser…</Button></DialogTrigger>
      <DialogContent className="sm:max-w-sm" onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle>Unlink Money from this browser?</DialogTitle>
        <DialogDescription>Unsaved Money changes will be lost. This session will lose Money access. Your ledger and other devices won’t change.</DialogDescription>
        <div className="flex justify-end gap-2">
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          <Button variant="destructive" onClick={confirm}>Unlink this browser</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Command({ command, label }: { command: string; label: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      toast.success("Command copied");
    } catch {
      toast.error("Select the command and copy it manually.");
    }
  };
  return (
    <div className="flex items-center justify-between gap-1 rounded-md bg-muted px-2.5 py-1.5">
      <code className="select-all break-all text-foreground">{command}</code>
      <Button size="icon-sm" variant="ghost" aria-label={label} onClick={copy}><CopyIcon /></Button>
    </div>
  );
}

function Approval({ code }: { code: string }) {
  return <>
    <p>Approve this browser once to view and edit your ledger with your usual Tern sign-in. Only do this on a browser you trust.</p>
    <p>For an iPhone, use Settings → Phone in the Money owner’s browser instead.</p>
    <div className="space-y-2 rounded-lg border p-4 text-left">
      <p>On the computer running Tern, open Terminal and run this command:</p>
      <Command command={`tern money approve ${code}`} label="Copy approval command" />
      <p className="text-xs">That lets this browser use the ledger. To also manage settings, bank and broker connections, rules, imports and assistants, run <code className="text-foreground">tern money owner {code}</code> instead. Only do that for your own browser.</p>
      <p className="text-xs">The code lasts up to 5 minutes. Choose Check again after approval or to refresh an expired code.</p>
    </div>
  </>;
}

/** Money didn't start: usually Florin still runs on the same ledger, or the ledger wasn't brought into Tern yet. */
function Adoption() {
  return (
    <div className="space-y-2 rounded-lg border p-4 text-left">
      <p>Tern couldn’t open your ledger. Nothing was changed. On the computer running Tern, run:</p>
      <Command command="tern money status" label="Copy status command" />
      <p className="text-xs">It explains what’s in the way and what to do next. Mail and Calendar are still available.</p>
    </div>
  );
}

export function AccessPanel({ access, suspended, kept, retry }: {
  access: Access | null; suspended: boolean;
  /** Money is still there behind this, unsaved edits and all, and comes back by itself. */
  kept: boolean;
  retry: () => void;
}) {
  const approval = access?.state === "unlinked" || access?.state === "revoked";
  const message = !access ? "Checking Money access…" : access.state === "unlinked" ? "Money isn’t linked" :
    access.state === "revoked" ? "Money access ended" : access.state === "unavailable" && access.reason === "adoption" ? "Money needs attention" : "Money is unavailable";
  const Icon = approval ? LockKeyholeIcon : WalletIcon;
  return (
    <main className="flex flex-1 overflow-y-auto p-6 text-center">
      <div className="m-auto max-w-[410px] space-y-4 pb-12 text-[13px] leading-relaxed text-muted-foreground">
        <Icon className="mx-auto size-6" />
        <h2 role="status" className="text-lg font-semibold tracking-tight text-foreground">{message}</h2>
        {access && (suspended ? <p>Unlinking hasn’t been confirmed. Reload Tern to check access.</p> :
          approval && access.personal ? <p>Money is off for this session. Mail and Calendar are still available.</p> : <>
          {approval ? access.code ? <Approval code={access.code} /> : <p>Check again to see the current link. Reopen any entry from a fresh search.</p> :
            access.state === "unavailable" && access.reason === "adoption" ? <Adoption /> :
            <p>{access.state === "unavailable" && access.reason === "transport" ?
              "Open Tern on its computer, through Tailscale, or at your configured HTTPS address." :
              "Tern couldn’t reach Money just now. Check that Tern is up to date and running, then try again."} Mail and Calendar are still available.{kept && " Money opens where you left it, unsaved changes included, once it’s back."}</p>}
          <Button onClick={retry}>{approval ? "Check again" : "Try again"}</Button>
        </>)}
      </div>
    </main>
  );
}
