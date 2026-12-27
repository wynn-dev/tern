import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, CopyIcon, ExternalLinkIcon, Loader2Icon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAccounts } from "@/hooks/data";
import { type ThemePref, useTheme } from "@/hooks/theme";
import { type Account, type AiPatch, api, type Effort, type KeyHeader, type Settings } from "@/lib/api";
import { CATCHING_UP } from "@/lib/format";
import { forgetMailPlace } from "@/lib/mail-place";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { IconButton } from "./ui/icon-button";
import { Input } from "./ui/input";
import { PhoneSection } from "./phone";
import { UpdateSection } from "./update";
import { UnlinkButton } from "@/money/access";
import { PAGES } from "@/money/sections";
import { useWorkspace } from "@/money/shell";

const MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5 — fastest, lightest on your plan" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5 — balanced" },
  { id: "claude-opus-5-5", label: "Opus 5.5 — best writing" },
];

const EFFORTS: { id: Effort | ""; label: string }[] = [
  { id: "", label: "Default effort" },
  { id: "low", label: "Low effort" },
  { id: "medium", label: "Medium effort" },
  { id: "high", label: "High effort" },
  { id: "xhigh", label: "Extra high effort" },
  { id: "max", label: "Max effort" },
];

const KEY_HEADERS: { id: KeyHeader; label: string }[] = [
  { id: "x-api-key", label: "x-api-key" },
  { id: "bearer", label: "Bearer token" },
];

const THEMES: { pref: ThemePref; label: string }[] = [
  { pref: "light", label: "Light" },
  { pref: "dark", label: "Dark" },
  { pref: "system", label: "System" },
];

/**
 * Ask every account to sync, and say so. The server syncs in the background,
 * so this confirms the sync started; new mail streams in as it lands.
 */
export function checkForMail(accounts: Account[], qc: QueryClient) {
  if (!accounts.length) return void toast("No accounts yet", { description: "Add a Gmail account in Settings." });
  const id = toast.loading("Checking for new mail…");
  void Promise.all(accounts.map((a) => api.sync(a.id)))
    .then(
      () => toast.success(accounts.length === 1 ? `Checking ${accounts[0].email} for new mail` : `Checking ${accounts.length} accounts for new mail`, { id }),
      (e: Error) => toast.error(`Couldn't check for new mail: ${e.message}`, { id }),
    )
    .finally(() => qc.invalidateQueries({ queryKey: ["accounts"] }));
}

/** After an account is gone: stop showing it, or a view filtered to it sits empty with nothing to say why. */
export function forgetAccount(id: string) {
  forgetMailPlace(id);
  const { view, account, selected, setView, select } = useStore.getState();
  if (account === id) setView(view, null);
  else if (selected?.startsWith(`${id}:`)) select(null);
}

export function SettingsDialog() {
  const { settingsOpen, set } = useStore();
  return (
    <Dialog open={settingsOpen} onOpenChange={(o) => set({ settingsOpen: o })}>
      <DialogContent className="max-h-[85vh] grid-cols-1 overflow-y-auto sm:max-w-[600px]">
        <DialogTitle>Settings</DialogTitle>
        <DialogDescription className="-mt-3">Accounts, Money, your phone, AI and updates.</DialogDescription>
        {settingsOpen && <SettingsBody />}
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children, hint }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div>
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function SettingsBody() {
  const qc = useQueryClient();
  const { data: accts } = useAccounts();
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const { data: session } = useQuery({ queryKey: ["session"], queryFn: api.session });
  const { data: ai } = useQuery({ queryKey: ["ai-status"], queryFn: api.aiStatus });
  const [paste, setPaste] = useState("");

  const connect = useMutation({
    mutationFn: api.connect,
    onSuccess: ({ url }) => window.open(url, "_self"),
    onError: (e) => toast.error(e.message),
  });
  const complete = useMutation({
    mutationFn: () => api.completeConnect(paste),
    onSuccess: ({ account }) => {
      toast.success(`Connected ${account.email}`);
      setPaste("");
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error(e.message),
  });
  const saveAi = useMutation({
    mutationFn: (ai: AiPatch) => api.saveSettings({ ai }),
    // show the change at once, and put it back if the save fails so nothing looks saved that isn't
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ["settings"] });
      const prev = qc.getQueryData<Settings>(["settings"]);
      // an effort of "" (Default) shows as Default until the refetch drops it
      if (prev) qc.setQueryData<Settings>(["settings"], { ...prev, ai: { ...prev.ai, ...patch } as Settings["ai"] });
      return { prev };
    },
    onError: (e, _, ctx) => {
      if (ctx?.prev) qc.setQueryData(["settings"], ctx.prev);
      toast.error(`Couldn't save the AI settings: ${e.message}`);
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["settings"] }), qc.invalidateQueries({ queryKey: ["ai-status"] })]),
  });

  // opened from Money, Settings begins with Money's
  const inMoney = useWorkspace()?.inMoney;
  return (
    <div className="space-y-7">
      {inMoney && <MoneySection />}

      <Section title="Accounts" hint="Every account syncs on its own and lands in one unified inbox.">
        <div className="divide-y rounded-lg border">
          {accts?.accounts.map((a) => <AccountRow key={a.id} account={a} onReconnect={() => connect.mutate()} />)}
          {!accts?.accounts.length && <div className="px-3 py-4 text-[13px] text-muted-foreground">No accounts yet.</div>}
        </div>
        <Button onClick={() => connect.mutate()} disabled={connect.isPending || session?.demo || !settings?.google.configured}>
          {connect.isPending ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} Add Gmail account
        </Button>
        {session?.demo && <p className="text-[12px] text-muted-foreground">This is the demo: adding accounts is off.</p>}
        {settings?.google.configured && !session?.demo && (
          <details className="text-[12px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">Google couldn't send you back here?</summary>
            <p className="mt-2">Copy the address of the page Google sent you to (it starts with {settings.redirectUri}) and paste it here.</p>
            <div className="mt-2 flex gap-2">
              <Input value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="The address Google sent you to" placeholder={`${settings.redirectUri}?code=…`} />
              <Button variant="outline" disabled={!paste || complete.isPending} onClick={() => complete.mutate()}>
                Connect
              </Button>
            </div>
          </details>
        )}
      </Section>

      {!session?.demo && <GoogleSection settings={settings} />}

      <AppearanceSection />

      {!inMoney && <MoneySection />}

      <PhoneSection />

      <Section
        title="AI"
        hint={
          settings?.ai.baseUrl
            ? "Runs through Claude Code on this machine, on your own endpoint and key. Mail goes only to that endpoint."
            : "Runs through Claude Code on this machine, on your Claude subscription. Mail goes only to Claude."
        }
      >
        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex items-center gap-3">
            <div className="flex-1 text-[13px]">
              <div className="font-medium">Sort, summarize and draft with Claude</div>
              <div className="text-[12px] text-muted-foreground">
                {settings && !settings.ai.enabled
                  ? "Off. Tern sends nothing to Claude."
                  : !ai?.claudePath
                    ? settings?.ai.baseUrl
                      ? "Claude Code isn't installed on the server. Tern needs it for your own endpoint too."
                      : "Claude Code isn't installed on the server. Install it and run `claude /login` to sign in."
                    : ai.lastError
                      ? `Last error: ${ai.lastError}`
                      : `${ai.classified} conversations sorted since start`}
              </div>
            </div>
            <Toggle label="Sort, summarize and draft with Claude" on={!!settings?.ai.enabled} onChange={(enabled) => saveAi.mutate({ enabled })} />
          </div>
          {/* a custom endpoint may name its models differently, so there they're typed in */}
          <ModelPick label="Sorting" free={!!settings?.ai.baseUrl} value={settings?.ai.classifyModel} onChange={(classifyModel) => saveAi.mutate({ classifyModel })}>
            <EffortPick label="Sorting" value={settings?.ai.classifyEffort} onChange={(classifyEffort) => saveAi.mutate({ classifyEffort })} />
          </ModelPick>
          <ModelPick label="Summaries & drafts" free={!!settings?.ai.baseUrl} value={settings?.ai.writeModel} onChange={(writeModel) => saveAi.mutate({ writeModel })}>
            <EffortPick label="Summaries & drafts" value={settings?.ai.writeEffort} onChange={(writeEffort) => saveAi.mutate({ writeEffort })} />
          </ModelPick>
          <p className="text-[12px] text-muted-foreground">
            Higher effort thinks longer: slower answers, and more of your {settings?.ai.baseUrl ? "endpoint's tokens" : "Claude limits"}. Sorting runs in the
            background on every new thread, so keep it on Default or Low.
          </p>
        </div>
        <datalist id="tern-models">
          {MODELS.map((m) => (
            <option key={m.id} value={m.id} />
          ))}
        </datalist>
        {settings && <EndpointFields ai={settings.ai} />}
      </Section>

      <UpdateSection />

      {session?.passwordRequired && (
        <Button variant="ghost" onClick={() => api.signOut().then(() => location.reload())}>
          Sign out
        </Button>
      )}
    </div>
  );
}

function AccountRow({ account: a, onReconnect }: { account: Account; onReconnect: () => void }) {
  const qc = useQueryClient();
  const sync = useMutation({
    mutationFn: () => api.sync(a.id),
    onSuccess: () => toast.success(`Checking ${a.email} for new mail`),
    onError: (e) => toast.error(`Couldn't check ${a.email}: ${e.message}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["accounts"] }),
  });
  const remove = useMutation({
    mutationFn: () => api.removeAccount(a.id),
    onSuccess: () => {
      forgetAccount(a.id);
      toast.success(`Removed ${a.email}`, { description: "Its mail is gone from Tern. Gmail still has it." });
      return qc.invalidateQueries();
    },
    onError: (e) => toast.error(`Couldn't remove ${a.email}: ${e.message}`),
  });
  const syncing = sync.isPending || a.status === "syncing";
  const [editing, setEditing] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="size-2 rounded-full" style={{ background: a.color }} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{a.email}</div>
          <div className={cn("text-[12px]", a.status === "error" ? "text-destructive" : "text-muted-foreground")}>
            {a.status === "error" ? a.error : a.status === "limited" ? CATCHING_UP : syncing ? "Syncing…" : "Up to date"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditing((e) => !e)}
          aria-expanded={editing}
          className="h-7 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {a.signature ? "Signature" : "Add signature"}
        </button>
        {a.status === "error" && (
          <Button size="sm" variant="outline" onClick={onReconnect}>
            Reconnect
          </Button>
        )}
        <IconButton label={`Check ${a.email} for new mail`} disabled={sync.isPending} onClick={() => sync.mutate()}>
          <RefreshCwIcon className={cn("!size-3.5", syncing && "animate-spin")} />
        </IconButton>
        <IconButton
          label={`Remove ${a.email}`}
          disabled={remove.isPending}
          onClick={() => {
            if (!confirm(`Remove ${a.email} from Tern? Its mail is deleted from Tern only, never from Gmail.`)) return;
            remove.mutate();
          }}
        >
          {remove.isPending ? <Loader2Icon className="!size-3.5 animate-spin" /> : <Trash2Icon className="!size-3.5" />}
        </IconButton>
      </div>
      {editing && <SignatureEditor account={a} />}
    </div>
  );
}

/**
 * What goes under mail from this account: saved a moment after you stop typing, and as the field goes (closing
 * Settings with Esc takes it away without a blur).
 */
function SignatureEditor({ account: a }: { account: Account }) {
  const qc = useQueryClient();
  const [v, setV] = useState(a.signature ?? "");
  const [saving, setSaving] = useState(0);
  const saved = useRef(a.signature ?? "");
  const latest = useRef(v);
  latest.current = v;
  // a plain call, not a mutation: it has to finish after the field has gone
  const persist = useRef((signature: string) => {
    if (signature.trimEnd() === saved.current.trimEnd()) return;
    saved.current = signature;
    setSaving((n) => n + 1);
    api
      .updateAccount(a.id, { signature })
      .then(
        () => qc.invalidateQueries({ queryKey: ["accounts"] }),
        (e: Error) => toast.error(`Couldn't save the signature: ${e.message}`),
      )
      .finally(() => setSaving((n) => n - 1));
  }).current;
  useEffect(() => {
    const t = setTimeout(() => persist(v), 800);
    return () => clearTimeout(t);
  }, [v, persist]);
  useEffect(() => () => persist(latest.current), [persist]);
  return (
    <div className="px-3 pb-3 pl-8">
      <textarea
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => persist(v)}
        rows={3}
        aria-label={`Signature for ${a.email}`}
        placeholder={"Your name\nWhat you do · how to reach you"}
        className="block w-full resize-y rounded-md border bg-transparent px-2.5 py-2 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/60 focus-visible:border-foreground/25"
      />
      <p className="mt-1.5 text-[12px] text-muted-foreground">
        {saving ? "Saving…" : "Goes under new mail, replies and forwards from this account. Plain text."}
      </p>
    </div>
  );
}

/** The one way to Money's settings, and to unlinking this browser once Money has been opened in it. */
export function MoneySection() {
  const { set } = useStore();
  const money = useWorkspace();
  if (!money) return null;
  const leaving = (go: () => void) => () => { set({ settingsOpen: false }); go(); };
  return (
    <Section title="Money">
      <ul className="divide-y overflow-hidden rounded-lg border">
        {PAGES["/settings"].map((p) => (
          <li key={p.to}>
            <button type="button" onClick={leaving(() => money.go(p.to))}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{p.label}</span>
                <span className="block text-[12px] text-muted-foreground">{p.about}</span>
              </span>
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      {money.unlink && <UnlinkButton confirm={leaving(money.unlink)} />}
    </Section>
  );
}

function AppearanceSection() {
  const { pref, setPref } = useTheme();
  return (
    <Section title="Appearance" hint="System follows your computer's light or dark setting as it changes.">
      <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-lg border p-0.5">
        {THEMES.map((t) => (
          <button
            key={t.pref}
            role="radio"
            aria-checked={pref === t.pref}
            onClick={() => setPref(t.pref)}
            className={cn(
              "h-7 rounded-md px-3 text-[13px] font-medium text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
              pref === t.pref && "bg-accent text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
    </Section>
  );
}

function GoogleSection({ settings }: { settings?: Awaited<ReturnType<typeof api.settings>> }) {
  const qc = useQueryClient();
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const save = useMutation({
    mutationFn: () => api.saveSettings({ google: { clientId: id, clientSecret: secret } }),
    onSuccess: () => {
      toast.success("Google connection saved");
      setSecret("");
      void qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error(`Couldn't save the Google connection: ${e.message}`),
  });
  if (!settings) return null;
  return (
    <Section title="Google connection" hint="Tern signs in to Gmail through your own Google Cloud OAuth client, so your mail never passes through anyone else.">
      {settings.google.configured ? (
        <div className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
          <CheckIcon className="size-4 text-emerald-500" />
          <span className="flex-1 truncate">Client {settings.google.clientId.slice(0, 24)}…</span>
        </div>
      ) : (
        <ol className="list-decimal space-y-1 pl-5 text-[12.5px] text-muted-foreground">
          <li>
            Create a project in{" "}
            <a className="text-brand" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
              Google Cloud <ExternalLinkIcon className="inline size-3" />
            </a>{" "}
            and enable the{" "}
            <a className="text-brand" href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">
              Gmail API
            </a>
            .
          </li>
          <li>On the OAuth consent screen, pick External, add your Gmail addresses as test users, then Publish app (in Testing, Google signs you out every 7 days).</li>
          <li>Create an OAuth client ID of type Web application with this redirect URI:</li>
        </ol>
      )}
      <div className="flex items-center gap-2 rounded-md bg-muted px-2.5 py-1.5 font-mono text-[12px]">
        <span className="flex-1 truncate">{settings.redirectUri}</span>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(settings.redirectUri);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          aria-label={copied ? "Copied" : "Copy the redirect URI"}
          title="Copy"
          className="text-muted-foreground hover:text-foreground"
        >
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Input value={id} onChange={(e) => setId(e.target.value)} aria-label="Client ID" placeholder="Client ID" />
        <Input value={secret} onChange={(e) => setSecret(e.target.value)} aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" />
      </div>
      <Button variant="outline" disabled={!id || !secret || save.isPending} onClick={() => save.mutate()}>
        {settings.google.configured ? "Replace client" : "Save"}
      </Button>
    </Section>
  );
}

/** Back on the Claude login, a model named for the endpoint wouldn't be found: put it back to the default. */
const claudeModels = (ai: Settings["ai"]) => ({
  ...(MODELS.some((m) => m.id === ai.classifyModel) ? {} : { classifyModel: "claude-haiku-5-5" }),
  ...(MODELS.some((m) => m.id === ai.writeModel) ? {} : { writeModel: "claude-sonnet-5-5" }),
});

/** Optional: your own Anthropic-compatible endpoint and key. Empty, Tern uses the Claude Code login. */
function EndpointFields({ ai }: { ai: Settings["ai"] }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(ai.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [header, setHeader] = useState<KeyHeader>(ai.keyHeader ?? "x-api-key");
  const save = useMutation({
    mutationFn: (patch: AiPatch) => api.saveSettings({ ai: patch }),
    onSuccess: (_, patch) => {
      toast.success(patch.baseUrl ? "Tern's AI now uses your endpoint" : "Tern's AI is back on your Claude Code login");
      setKey("");
      if (!patch.baseUrl) setUrl("");
    },
    onError: (e) => toast.error(`Couldn't save the endpoint: ${e.message}`),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["settings"] }), qc.invalidateQueries({ queryKey: ["ai-status"] })]),
  });
  const changed = url.trim() !== (ai.baseUrl ?? "") || !!key || header !== (ai.keyHeader ?? "x-api-key");
  return (
    <details open={!!ai.baseUrl} className="rounded-lg border p-3 text-[13px]">
      <summary className="cursor-pointer select-none font-medium">Your own endpoint (optional)</summary>
      <div className="mt-3 space-y-2.5">
        <p className="text-[12px] text-muted-foreground">
          Any Anthropic-compatible endpoint. Claude Code still makes every call; it sends them there with this key instead of your Claude login. Leave the URL empty to use the login.
        </p>
        <Input value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Endpoint URL" placeholder="Endpoint URL, like https://llm.example.com" />
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-label="API key"
          placeholder={ai.apiKeySet ? "API key is set · type a new one to replace it" : "API key"}
          type="password"
          autoComplete="off"
        />
        <div className="flex items-center gap-3">
          <span className="w-36 text-muted-foreground">Send the key as</span>
          <div role="radiogroup" aria-label="Send the key as" className="inline-flex rounded-lg border p-0.5">
            {KEY_HEADERS.map((h) => (
              <button
                key={h.id}
                role="radio"
                aria-checked={header === h.id}
                onClick={() => setHeader(h.id)}
                className={cn(
                  "h-7 rounded-md px-3 text-[13px] font-medium text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  header === h.id && "bg-accent text-foreground",
                )}
              >
                {h.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!changed || !url.trim() || (!key && !ai.apiKeySet) || save.isPending}
            onClick={() => save.mutate({ baseUrl: url.trim(), keyHeader: header, ...(key ? { apiKey: key } : {}) })}
          >
            {save.isPending && <Loader2Icon className="animate-spin" />} Save endpoint
          </Button>
          {(ai.baseUrl || ai.apiKeySet) && (
            <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ baseUrl: "", apiKey: "", ...claudeModels(ai) })}>
              Use my Claude login instead
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}

const SELECT = "h-8 rounded-md border bg-transparent px-2 text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 dark:bg-input/30";

/** A model picker, with `children` (its effort picker) beside it. */
function ModelPick({ label, value, free, onChange, children }: { label: string; value?: string; free?: boolean; onChange: (v: string) => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-[13px]">
      <label className="flex min-w-0 flex-1 items-center gap-3 max-sm:basis-full">
        <span className="w-24 shrink-0 text-muted-foreground sm:w-36">{label}</span>
        {free ? (
          <Input
            // keyed by the saved value, so a save (or a failed one) shows what the server holds
            key={value}
            defaultValue={value}
            list="tern-models"
            aria-label={`${label} model`}
            placeholder="Model name, as your endpoint calls it"
            className="h-8 w-0 flex-1"
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== value && onChange(e.target.value.trim())}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        ) : (
          // w-0: a select is as wide as its longest option, which beside the effort would widen the dialog
          <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(SELECT, "w-0 flex-1")}>
            {/* a name typed in for an endpoint that's since been cleared */}
            {value && !MODELS.some((m) => m.id === value) && <option value={value}>{value}</option>}
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
      </label>
      {children}
    </div>
  );
}

function EffortPick({ label, value, onChange }: { label: string; value?: Effort; onChange: (v: Effort | "") => void }) {
  return (
    <select aria-label={`${label} reasoning effort`} value={value ?? ""} onChange={(e) => onChange(e.target.value as Effort | "")} className={cn(SELECT, "w-36 shrink-0")}>
      {EFFORTS.map((e) => (
        <option key={e.id} value={e.id}>
          {e.label}
        </option>
      ))}
    </select>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150", on ? "bg-brand" : "bg-input")}
    >
      <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform duration-150 ease-(--ease-snap)", on && "translate-x-4")} />
    </button>
  );
}
