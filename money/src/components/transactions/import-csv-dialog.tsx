import { useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { api, queries } from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { importCsv, invalidateAfterEdit, previewCsv, qs } from "./queries"
import type { CsvPreview } from "@/shared/import"
import type { CsvMapping, TransactionPage } from "@/shared/types"

type Step = "file" | "review"

/**
 * Choose a destination and file, then review the mapping and totals together.
 */
export function ImportCsvDialog({
  open,
  onOpenChange,
  accountId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preselects the account, e.g. from an account's ⋯ › Import CSV. */
  accountId?: number
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] min-w-0 flex-col gap-0 p-0 sm:max-w-3xl">
        {open && (
          <ImportFlow
            defaultAccountId={accountId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ImportFlow({
  defaultAccountId,
  onDone,
}: {
  defaultAccountId?: number
  onDone: () => void
}) {
  const client = useQueryClient()
  const accounts = (useQuery(queries.accounts()).data ?? []).filter(
    (a) => !a.closed && a.type !== "investment"
  )
  const [step, setStep] = useState<Step>("file")
  const [accountId, setAccountId] = useState(
    accounts.find((a) => a.id === defaultAccountId)?.id
  )
  const account = accounts.find((a) => a.id === accountId)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  const [error, setError] = useState<string | null>(null)

  const read = useMutation({
    mutationFn: (input: { mapping?: CsvMapping }) =>
      previewCsv(accountId!, file!.text, input.mapping),
    onSuccess: (next) => {
      setPreview(next)
      setError(null)
    },
    onError: (e) => setError(e.message),
  })

  const undo = useMutation({
    mutationFn: async (change: number) => {
      // Pages are at most 1000 rows; an import can be far bigger.
      const ids: number[] = []
      for (let total = Infinity; ids.length < total;) {
        const page = await api<TransactionPage>(
          `/transactions${qs({ change, limit: 1000, offset: ids.length })}`
        )
        if (!page.items.length) break
        ids.push(...page.items.map((t) => t.id))
        total = page.total
      }
      if (ids.length)
        await api<void>("/transactions", { method: "DELETE", body: { ids } })
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => invalidateAfterEdit(client),
  })

  const run = useMutation({
    mutationFn: () =>
      importCsv(accountId!, file!.text, preview!.mapping, file!.name),
    onSuccess: (result) => {
      invalidateAfterEdit(client)
      onDone()
      const already = result.skipped
        ? ` · ${result.skipped} already in florin`
        : ""
      toast(
        `Imported ${result.added} ${result.added === 1 ? "transaction" : "transactions"}${already}`,
        result.change
          ? {
              action: {
                label: "Undo",
                onClick: () => undo.mutate(result.change!),
              },
            }
          : undefined
      )
    },
    onError: (e) => setError(e.message),
  })

  const remap = (patch: Partial<CsvMapping>) => {
    if (!preview || read.isPending || run.isPending) return
    const mapping = { ...preview.mapping, ...patch }
    setPreview({ ...preview, mapping, added: null, skipped: null, error: null })
    read.mutate({ mapping })
  }

  return (
    <>
      <DialogHeader className="shrink-0 px-4 pt-5 pr-12 pb-4 text-left sm:px-6">
        <DialogTitle className="text-lg">
          {step === "file"
            ? "Import CSV"
            : `Review import · ${account?.name ?? "Account unavailable"}`}
        </DialogTitle>
        {step === "review" && (
          <p className="truncate text-sm text-muted-foreground">
            {file?.name} · {account?.currency}
          </p>
        )}
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto px-4 pb-5 sm:px-6">
        {!accounts.length && (
          <p className="text-muted-foreground">
            Add an open, non-investment account before importing a CSV.
          </p>
        )}
        {step === "file" && accounts.length > 0 && (
          <div className="flex flex-col gap-5" inert={read.isPending}>
            <DropZone
              file={file?.name ?? null}
              onFile={(name, text) => {
                setFile({ name, text })
                setPreview(null)
                setError(null)
              }}
            />
            <Field>
              <FieldLabel htmlFor="import-account">Into account</FieldLabel>
              <Select
                value={accountId?.toString() ?? ""}
                onValueChange={(v) => {
                  setAccountId(Number(v))
                  setError(null)
                  setPreview(null)
                }}
              >
                <SelectTrigger id="import-account" className="w-full sm:w-72">
                  <SelectValue placeholder="Account" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id.toString()}>
                      {a.name} · {a.currency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}

        {step === "review" && preview && (
          <div inert={read.isPending || run.isPending}>
            <MapColumns preview={preview} onChange={remap} />
          </div>
        )}
      </div>
      <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-between gap-2 rounded-b-xl border-t bg-background px-4 py-3 sm:justify-between sm:px-6">
        {(error || preview?.error) && (
          <p
            role="alert"
            className="max-h-24 w-full overflow-auto text-sm break-words text-negative"
          >
            {error || preview?.error}
          </p>
        )}
        {step === "review" && preview && (
          <>
            <Button
              variant="ghost"
              disabled={read.isPending || run.isPending}
              onClick={() => {
                setStep("file")
                setError(null)
                setPreview(null)
              }}
            >
              Back
            </Button>
            <span
              aria-live="polite"
              className="text-sm text-muted-foreground tabular-nums"
            >
              {read.isPending
                ? "Checking…"
                : preview.skipped
                  ? `${preview.skipped} already imported`
                  : `${preview.rows} ${preview.rows === 1 ? "row" : "rows"}`}
            </span>
            {preview.added === 0 ? (
              <Button onClick={onDone}>Done</Button>
            ) : (
              <Button
                disabled={
                  !account || !preview.added || read.isPending || run.isPending
                }
                onClick={() => run.mutate()}
              >
                {run.isPending && <Spinner />}Import {preview.added ?? ""}
              </Button>
            )}
          </>
        )}
        {step === "file" && (
          <Button
            className="ml-auto"
            disabled={!file || !account || read.isPending}
            onClick={() =>
              read.mutate({}, { onSuccess: () => setStep("review") })
            }
          >
            {read.isPending && <Spinner />}Review import
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

function DropZone({
  file,
  onFile,
}: {
  file: string | null
  onFile: (name: string, text: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const take = async (f: File | undefined) => {
    if (f) onFile(f.name, await f.text())
  }
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        void take(e.dataTransfer.files[0])
      }}
      className={cn(
        "flex h-36 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-foreground/20 text-sm transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        over && "border-foreground/40 bg-muted/50"
      )}
    >
      {file ? (
        <>
          <span className="max-w-full truncate px-4 font-medium">{file}</span>
          <span className="text-muted-foreground">Choose another file</span>
        </>
      ) : (
        <>
          <span className="font-medium">Drop a CSV file here</span>
          <span className="text-muted-foreground">or choose one</span>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={(e) => void take(e.target.files?.[0])}
      />
    </button>
  )
}

const NONE = "__none"

function ColumnSelect({
  id,
  label,
  value,
  headers,
  optional,
  onChange,
}: {
  id: string
  label: string
  value: string | undefined
  headers: string[]
  optional?: boolean
  onChange: (value: string | undefined) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value || NONE}
        onValueChange={(v) => onChange(v === NONE ? undefined : v)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {optional && <SelectItem value={NONE}>None</SelectItem>}
          {headers.map((h) => (
            <SelectItem key={h} value={h}>
              {h}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

function MapColumns({
  preview,
  onChange,
}: {
  preview: CsvPreview
  onChange: (patch: Partial<CsvMapping>) => void
}) {
  const { mapping, headers } = preview
  const split = !mapping.amount && !!(mapping.inflow || mapping.outflow)
  const roles = new Map<string, string>()
  const role = (name: string | undefined, as: string) => {
    if (name) roles.set(name, as)
  }
  role(mapping.date, "Date")
  role(mapping.payee, "Payee")
  role(mapping.notes, "Memo")
  if (split) {
    role(mapping.inflow, "In")
    role(mapping.outflow, "Out")
  } else role(mapping.amount, "Amount")

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <ColumnSelect
          id="map-date"
          label="Date"
          value={mapping.date}
          headers={headers}
          onChange={(date) => onChange({ date: date ?? "" })}
        />
        <Field>
          <FieldLabel htmlFor="map-date-format">Date format</FieldLabel>
          <Select
            value={mapping.dateFormat ?? "YYYY-MM-DD"}
            onValueChange={(v) =>
              onChange({ dateFormat: v as CsvMapping["dateFormat"] })
            }
          >
            <SelectTrigger id="map-date-format" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(
                [
                  "YYYY-MM-DD",
                  "DD/MM/YYYY",
                  "MM/DD/YYYY",
                  "DD.MM.YYYY",
                ] as const
              ).map((f) => (
                <SelectItem key={f} value={f}>
                  {f}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <ColumnSelect
          id="map-payee"
          label="Payee"
          value={mapping.payee}
          headers={headers}
          optional
          onChange={(payee) => onChange({ payee: payee ?? "" })}
        />
        <ColumnSelect
          id="map-notes"
          label="Memo"
          value={mapping.notes}
          headers={headers}
          optional
          onChange={(notes) => onChange({ notes })}
        />
        <Field className="col-span-2">
          <FieldLabel>Amount</FieldLabel>
          <ToggleGroup
            type="single"
            spacing={0}
            value={split ? "split" : "one"}
            onValueChange={(v) => {
              if (v === "split")
                onChange({
                  amount: undefined,
                  inflow: mapping.amount ?? headers[0],
                  outflow: mapping.amount ?? headers[0],
                })
              else if (v === "one")
                onChange({
                  amount: mapping.inflow ?? mapping.outflow ?? headers[0],
                  inflow: undefined,
                  outflow: undefined,
                })
            }}
            className="h-9 w-full rounded-md bg-muted p-0.5"
          >
            {(
              [
                ["one", "One column"],
                ["split", "In and out"],
              ] as const
            ).map(([value, text]) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className="h-8 flex-1 rounded-[5px]! px-2 text-xs text-muted-foreground hover:bg-transparent data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs data-[state=on]:hover:bg-background"
              >
                {text}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        {split ? (
          <>
            <ColumnSelect
              id="map-in"
              label="In"
              value={mapping.inflow}
              headers={headers}
              optional
              onChange={(inflow) => onChange({ inflow })}
            />
            <ColumnSelect
              id="map-out"
              label="Out"
              value={mapping.outflow}
              headers={headers}
              optional
              onChange={(outflow) => onChange({ outflow })}
            />
          </>
        ) : (
          <ColumnSelect
            id="map-amount"
            label="Amount column"
            value={mapping.amount}
            headers={headers}
            onChange={(amount) => onChange({ amount })}
          />
        )}
        <Field>
          <FieldLabel htmlFor="map-decimal">Decimal mark</FieldLabel>
          <Select
            value={mapping.decimal ?? "."}
            onValueChange={(v) => onChange({ decimal: v as "." | "," })}
          >
            <SelectTrigger id="map-decimal" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value=".">1,234.56</SelectItem>
              <SelectItem value=",">1.234,56</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              {headers.map((h) => (
                <th
                  key={h}
                  className="px-3 py-2 align-bottom font-normal whitespace-nowrap"
                >
                  <span className="block text-xs text-muted-foreground">
                    {roles.get(h) ?? " "}
                  </span>
                  <span
                    className={cn(
                      roles.has(h) ? "font-medium" : "text-muted-foreground"
                    )}
                  >
                    {h}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.sample.map((row, i) => (
              <tr key={i} className="border-b last:border-0">
                {headers.map((h, j) => (
                  <td
                    key={h}
                    className={cn(
                      "max-w-56 truncate px-3 py-2 whitespace-nowrap tabular-nums",
                      !roles.has(h) && "text-muted-foreground"
                    )}
                  >
                    {row[j]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
