// Settings › General: the running version, the last check and its result,
// Update now, and the switch for automatic updates (src/server/update.ts).
import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { UpdateStatus } from "@/shared/update"
import { capitalise } from "@/components/settings/mcp"
import { Aside, SettingsRow } from "@/components/settings/row"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api, queries } from "@/lib/api"
import { formatDateTime, formatRelative } from "@/lib/format"

export function UpdateRows() {
  const queryClient = useQueryClient()
  const status = useQuery({
    ...queries.update(),
    // While an update runs, florin restarts: keep asking until it answers
    // as the new version, or says how it ended.
    refetchInterval: (query) => (query.state.data?.updating ? 2000 : false),
  })
  const set = (data: UpdateStatus) =>
    queryClient.setQueryData(queries.update().queryKey, data)
  const updateNow = useMutation({
    mutationFn: () => api<UpdateStatus>("/update", { method: "POST" }),
    onSuccess: (data) => {
      set(data)
      if (data.outcome === "up-to-date") toast(capitalise(data.message ?? ""))
    },
    onError: (error) => toast.error(capitalise(error.message)),
  })
  const setAuto = useMutation({
    mutationFn: (auto: boolean) =>
      api<UpdateStatus>("/update", { method: "PATCH", body: { auto } }),
    onSuccess: set,
    onError: (error) => toast.error(capitalise(error.message)),
  })
  useReloadOnNewVersion(status.data)

  const data = status.data
  if (!data) return null
  if (!data.installed)
    return (
      <SettingsRow title="Version">
        <Aside>Development build</Aside>
        <span className="text-sm font-medium tabular-nums">{data.version}</span>
      </SettingsRow>
    )
  const busy = data.updating || updateNow.isPending
  const failed = data.outcome === "rolled-back" || data.outcome === "failed"
  return (
    <>
      <SettingsRow title="Version">
        <span className="text-sm font-medium tabular-nums">{data.version}</span>
        <Aside>
          {data.updating ? (
            "Updating…"
          ) : data.lastCheckAt ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>Checked {formatRelative(data.lastCheckAt)}</span>
              </TooltipTrigger>
              <TooltipContent>
                {formatDateTime(data.lastCheckAt)}
              </TooltipContent>
            </Tooltip>
          ) : (
            "Not checked yet"
          )}
        </Aside>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => updateNow.mutate()}
        >
          {busy && <Spinner />}
          Update now
        </Button>
      </SettingsRow>
      {data.message && (
        <SettingsRow title="Last result">
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={
                  failed
                    ? "truncate text-sm text-negative"
                    : "truncate text-sm text-muted-foreground"
                }
              >
                {data.message}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">
              {data.message}
              {data.at && ` (${formatDateTime(data.at)})`}
            </TooltipContent>
          </Tooltip>
        </SettingsRow>
      )}
      <SettingsRow title="Automatic updates" htmlFor="auto-update">
        <Switch
          id="auto-update"
          checked={data.auto}
          disabled={setAuto.isPending}
          onCheckedChange={(auto) => setAuto.mutate(auto)}
        />
      </SettingsRow>
    </>
  )
}

/**
 * Once florin answers as another version, the page's own code is the old
 * one's: say so and load it again. An update that went back says why.
 */
function useReloadOnNewVersion(data: UpdateStatus | undefined) {
  const first = useRef<string | null>(null)
  const wasUpdating = useRef(false)
  useEffect(() => {
    if (!data) return
    first.current ??= data.version
    if (data.version !== first.current) {
      toast(`Updated to florin ${data.version}`)
      setTimeout(() => window.location.reload(), 1500)
      return
    }
    if (wasUpdating.current && !data.updating && data.message)
      (data.outcome === "updated" ? toast : toast.error)(data.message)
    wasUpdating.current = data.updating
  }, [data])
}
