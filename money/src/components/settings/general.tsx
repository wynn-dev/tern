import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLoaderData, useRouter } from "@tanstack/react-router"
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react"
import { toast } from "sonner"
import type { Settings } from "@/shared/types"
import {
  CURRENCIES,
  LOCALES,
  currencyName,
  localeName,
  localeSample,
} from "@/components/settings/choices"
import { capitalise } from "@/components/settings/mcp"
import { Aside, SettingsRow, SettingsSection } from "@/components/settings/row"
import { UpdateRows } from "@/components/settings/updates"
import { THEMES } from "@/components/nav"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api, queries } from "@/lib/api"
import { formatDate, formatDateTime, getLocale } from "@/lib/format"
import { download, embedded } from "@/lib/platform"
import type { ExportKind } from "@/lib/platform"
import { useTheme } from "@/lib/theme"
import type { Theme } from "@/lib/theme"

const CONTROL = "w-44 sm:w-64"

function useSaveSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<Settings>) =>
      api<Settings>("/settings", { method: "PATCH", body: patch }),
    onSuccess: (settings) =>
      queryClient.setQueryData(queries.settings().queryKey, settings),
    onError: (error) => toast.error(capitalise(error.message)),
  })
}

export function GeneralSettings() {
  const settings = useQuery(queries.settings())
  // The currency row depends on setup's answer: wait for it rather than swap
  // a picker for fixed text once it arrives.
  const setup = useQuery(queries.setup())
  if (!settings.data || setup.isPending)
    return (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    )
  return (
    <div className="flex flex-col gap-10">
      <SettingsSection title="Money and time">
        <CurrencyRow settings={settings.data} />
        <ExchangeRatesRow />
        <LocaleRow settings={settings.data} />
        <TimeZoneRow settings={settings.data} />
      </SettingsSection>
      {/* In Tern, its own sign-in, theme and update cover these rows. */}
      <SettingsSection title="Access">
        {!embedded && <PasswordRow />}
        <PublicAddressRow settings={settings.data} />
        {!embedded && <SignOutRow />}
      </SettingsSection>
      <SettingsSection title={embedded ? "Ledger" : "This florin"}>
        {!embedded && <ThemeRow />}
        {!embedded && <UpdateRows />}
        <ExportRow />
      </SettingsSection>
    </div>
  )
}

export function CurrencyRow({ settings }: { settings: Settings }) {
  const setup = useQuery(queries.setup())
  const save = useSaveSettings()
  const queryClient = useQueryClient()
  const locale = getLocale()
  if (setup.data?.currencyFixed)
    return (
      <SettingsRow title="Budget currency">
        <Aside>Fixed once transactions exist</Aside>
        <span className="text-sm font-medium">{settings.currency}</span>
      </SettingsRow>
    )
  return (
    <SettingsRow title="Budget currency" htmlFor="currency">
      <Select
        value={settings.currency}
        onValueChange={(currency) =>
          save.mutate(
            { currency },
            { onSuccess: () => queryClient.invalidateQueries() }
          )
        }
      >
        <SelectTrigger id="currency" className={CONTROL}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="end" className="max-h-80">
          {CURRENCIES.map((c) => (
            <SelectItem key={c} value={c}>
              <span className="w-9 font-medium">{c}</span>
              <span className="text-muted-foreground">
                {currencyName(c, locale)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  )
}

function LocaleRow({ settings }: { settings: Settings }) {
  const save = useSaveSettings()
  const router = useRouter()
  const current = settings.locale || "en-GB"
  const options = LOCALES.includes(current) ? LOCALES : [current, ...LOCALES]
  return (
    <SettingsRow title="Locale" htmlFor="locale">
      <Select
        value={current}
        onValueChange={(locale) =>
          save.mutate(
            { locale },
            // The root route reloads the locale and re-renders every page.
            { onSuccess: () => void router.invalidate() }
          )
        }
      >
        <SelectTrigger id="locale" className={CONTROL}>
          <SelectValue>{localeName(current)}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" align="end" className="max-h-80">
          {options.map((tag) => (
            <SelectItem key={tag} value={tag}>
              {localeName(tag)}
              <span className="ml-auto pl-3 text-xs text-muted-foreground tabular-nums">
                {localeSample(tag)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  )
}

const ZONES: string[] =
  typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : []

/** The time zone "today" and "this month" are in: the machine's unless set. */
function TimeZoneRow({ settings }: { settings: Settings }) {
  const save = useSaveSettings()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [touch, setTouch] = useState(false)
  useEffect(() => setTouch(matchMedia("(pointer: coarse)").matches), [])
  const effective = useLoaderData({ from: "__root__" }).timeZone
  const pick = (timeZone: string) => {
    setOpen(false)
    if (timeZone === settings.timeZone) return
    save.mutate(
      { timeZone },
      // The root route reloads the zone and re-renders every page.
      { onSuccess: () => void router.invalidate() }
    )
  }
  const label = (zone: string) => zone.replace(/_/g, " ")
  return (
    <SettingsRow title="Time zone" htmlFor="time-zone">
      <Popover open={open} onOpenChange={setOpen}>
        {touch && <PopoverAnchor className="fixed inset-x-0 top-2 h-0" />}
        <PopoverTrigger asChild>
          <Button
            id="time-zone"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className={`${CONTROL} justify-between font-normal`}
          >
            <span className="truncate">
              {label(settings.timeZone || effective)}
            </span>
            <ChevronsUpDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align={touch ? "center" : "end"} className="w-72 p-0">
          <Command>
            <CommandInput placeholder="Search time zones" />
            <CommandList className="max-h-72">
              <CommandEmpty>No time zone by that name.</CommandEmpty>
              <CommandGroup>
                <CommandItem value="machine" onSelect={() => pick("")}>
                  This machine&rsquo;s
                  {!settings.timeZone && <CheckIcon className="ml-auto" />}
                </CommandItem>
                {ZONES.map((zone) => (
                  <CommandItem
                    key={zone}
                    value={zone}
                    keywords={[label(zone)]}
                    onSelect={() => pick(zone)}
                  >
                    {label(zone)}
                    {settings.timeZone === zone && (
                      <CheckIcon className="ml-auto" />
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </SettingsRow>
  )
}

function ThemeRow() {
  const [theme, setTheme] = useTheme()
  return (
    <SettingsRow title="Theme">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        value={theme}
        onValueChange={(v) => v && setTheme(v as Theme)}
      >
        {THEMES.map((t) => (
          <ToggleGroupItem
            key={t.value}
            value={t.value}
            className="px-3! data-[state=on]:bg-muted"
          >
            {t.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </SettingsRow>
  )
}

function PasswordRow() {
  const [open, setOpen] = useState(false)
  return (
    <SettingsRow title="Password">
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Change…
      </Button>
      <PasswordDialog open={open} onOpenChange={setOpen} />
    </SettingsRow>
  )
}

function PasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [error, setError] = useState<{ field: string; text: string } | null>(
    null
  )
  const change = useMutation({
    mutationFn: () =>
      api("/password", { method: "POST", body: { current, next } }),
    onSuccess: () => {
      onOpenChange(false)
      toast("Password changed. Other devices are signed out.")
    },
    onError: (e) =>
      setError({
        field: e.message.includes("current") ? "current" : "next",
        text: capitalise(e.message),
      }),
  })
  const reset = () => {
    setCurrent("")
    setNext("")
    setConfirm("")
    setError(null)
  }
  const invalid = (field: string) => error?.field === field || undefined
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) setTimeout(reset, 200)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (next.length < 8)
              return setError({ field: "next", text: "At least 8 characters" })
            if (next !== confirm)
              return setError({ field: "confirm", text: "Doesn't match" })
            change.mutate()
          }}
        >
          <FieldGroup className="gap-4">
            <Field data-invalid={invalid("current")}>
              <FieldLabel htmlFor="current-password">
                Current password
              </FieldLabel>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={current}
                aria-invalid={invalid("current")}
                onChange={(e) => {
                  setCurrent(e.target.value)
                  setError(null)
                }}
              />
              {invalid("current") && <FieldError>{error!.text}</FieldError>}
            </Field>
            <Field data-invalid={invalid("next")}>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={next}
                aria-invalid={invalid("next")}
                onChange={(e) => {
                  setNext(e.target.value)
                  setError(null)
                }}
              />
              {invalid("next") && <FieldError>{error!.text}</FieldError>}
            </Field>
            <Field data-invalid={invalid("confirm")}>
              <FieldLabel htmlFor="confirm-password">Confirm</FieldLabel>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirm}
                aria-invalid={invalid("confirm")}
                onChange={(e) => {
                  setConfirm(e.target.value)
                  setError(null)
                }}
              />
              {invalid("confirm") && <FieldError>{error!.text}</FieldError>}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={change.isPending}>
              {change.isPending && <Spinner />}
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Shown only when an account is in another currency than the budget's. */
function ExchangeRatesRow() {
  const queryClient = useQueryClient()
  const status = useQuery(queries.fxStatus())
  const refresh = useMutation({
    mutationFn: () => api("/fx/refresh", { method: "POST" }),
    onSuccess: (data) =>
      queryClient.setQueryData(queries.fxStatus().queryKey, data as never),
    onError: (error) => toast.error(capitalise(error.message)),
  })
  if (!status.data?.currencies.length) return null
  const dates = status.data.currencies.map((c) => c.latestDate)
  const oldest = dates.includes(null) ? null : dates.sort()[0]
  const error = status.data.job.lastError
  return (
    <SettingsRow title="Exchange rates">
      {error ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="truncate text-sm text-negative">
              ECB update failed
            </span>
          </TooltipTrigger>
          <TooltipContent>{error}</TooltipContent>
        </Tooltip>
      ) : (
        <Aside>
          {oldest ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <span className="hidden sm:inline">ECB · updated </span>
                  {formatDate(oldest)}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {status.data.job.lastSuccessAt
                  ? `Checked ${formatDateTime(status.data.job.lastSuccessAt)}`
                  : "Not checked yet"}
              </TooltipContent>
            </Tooltip>
          ) : (
            "ECB · no rates yet"
          )}
        </Aside>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={refresh.isPending || status.data.job.running}
        onClick={() => refresh.mutate()}
      >
        {(refresh.isPending || status.data.job.running) && <Spinner />}
        Update now
      </Button>
    </SettingsRow>
  )
}

function PublicAddressRow({ settings }: { settings: Settings }) {
  const save = useSaveSettings()
  const [value, setValue] = useState(settings.publicUrl)
  const [failed, setFailed] = useState(false)
  const commit = () => {
    if (value.trim() === settings.publicUrl) return
    save.mutate(
      { publicUrl: value },
      {
        onSuccess: (s) => {
          setValue(s.publicUrl)
          setFailed(false)
        },
        onError: () => setFailed(true),
      }
    )
  }
  return (
    <SettingsRow
      title={embedded ? "Bank and assistant address" : "Public address"}
      htmlFor="public-url"
    >
      <Input
        id="public-url"
        className={CONTROL}
        inputMode="url"
        spellCheck={false}
        autoComplete="off"
        placeholder={
          embedded
            ? "Not set: this computer only"
            : typeof window === "undefined"
              ? ""
              : window.location.origin
        }
        value={value}
        aria-invalid={failed || undefined}
        onChange={(e) => {
          setValue(e.target.value)
          setFailed(false)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit()
          if (e.key === "Escape") setValue(settings.publicUrl)
        }}
      />
    </SettingsRow>
  )
}

function ExportRow() {
  const exports: [ExportKind, string][] = [
    ["transactions", "Download CSV"],
    ["database", "Download database"],
  ]
  return (
    <SettingsRow title="Export">
      {exports.map(([kind, label]) => (
        <Button
          key={kind}
          variant="outline"
          size="sm"
          onClick={() => download(kind)}
        >
          {label}
        </Button>
      ))}
    </SettingsRow>
  )
}

function SignOutRow() {
  return (
    <SettingsRow title="Session">
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          await api("/session", { method: "DELETE" })
          window.location.href = "/login"
        }}
      >
        Sign out
      </Button>
    </SettingsRow>
  )
}
