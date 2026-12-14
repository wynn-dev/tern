import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import type { SetupStatus } from "@/shared/setup"
import type { StartParts } from "@/components/setup/steps"
import { Brand } from "@/components/setup/brand"
import { PasswordStep, StartStep } from "@/components/setup/steps"
import { SectionError } from "@/components/states"
import { Skeleton } from "@/components/ui/skeleton"
import { queries } from "@/lib/api"

type Step = 1 | 2

/**
 * First run, shown until a password exists: /setup, then /setup?step=2 for
 * accounts, categories and an assistant on one page, when any of them still
 * applies. The old ?step=3 and ?step=4 land on that page too.
 */
export const Route = createFileRoute("/setup")({
  validateSearch: (
    search: Record<string, unknown>
  ): { step?: Step; link?: number; linkError?: string } => {
    // Back from the bank after "Link a bank" in step 2: stay on step 2
    // with ?link / ?linkError, so the bank dialog asks which account to link.
    const link = Number(search.link) || undefined
    const linkError =
      typeof search.linkError === "string" ? search.linkError : undefined
    if (link || linkError) return { step: 2, link, linkError }
    const step = Number(search.step)
    return step >= 2 && step <= 4 ? { step: 2 } : {}
  },
  component: Setup,
})

/** The parts of step 2 that still apply; none, and there is no step 2. */
function startParts(status: SetupStatus): StartParts {
  return {
    accounts: status.accounts === 0,
    categories: status.categoriesReplaceable,
    assistant: status.mcpTokens === 0,
  }
}

const anyPart = (parts: StartParts) =>
  parts.accounts || parts.categories || parts.assistant

function Setup() {
  const { step: requested } = Route.useSearch()
  const navigate = useNavigate()
  const status = useQuery({ ...queries.setup(), staleTime: 0 })
  const step: Step | null = status.data?.needsSetup ? 1 : (requested ?? null)

  // Signed in with nothing left to set up: the dashboard.
  useEffect(() => {
    if (status.data && step === null) void navigate({ to: "/", replace: true })
  }, [status.data, step, navigate])

  const afterPassword = async () => {
    const fresh = (await status.refetch()).data
    if (!fresh || anyPart(startParts(fresh)))
      await navigate({ to: "/setup", search: { step: 2 } })
    else await navigate({ to: "/" })
  }

  return (
    <main className="flex min-h-svh flex-col items-center px-5 py-10 sm:py-20">
      <div
        className={
          step === 2
            ? "flex w-full max-w-2xl flex-col gap-10"
            : "flex w-full max-w-sm flex-col gap-10"
        }
      >
        <div className="flex items-center justify-between gap-4">
          <Brand />
          {status.data && step !== null && (
            <p className="text-[13px] text-muted-foreground tabular-nums">
              {step === 1
                ? anyPart(startParts(status.data))
                  ? "1 of 2"
                  : null
                : "2 of 2"}
            </p>
          )}
        </div>
        {status.isError ? (
          <SectionError onRetry={() => void status.refetch()} />
        ) : !status.data || step === null ? (
          <Skeleton className="h-96 rounded-md" />
        ) : step === 1 ? (
          <PasswordStep
            status={status.data}
            onDone={() => void afterPassword()}
          />
        ) : (
          <Start
            status={status.data}
            onDone={() => void navigate({ to: "/" })}
          />
        )}
      </div>
    </main>
  )
}

/** Step 2, its parts fixed when it opens so none vanishes while in use. */
function Start({
  status,
  onDone,
}: {
  status: SetupStatus
  onDone: () => void
}) {
  const [parts] = useState(() => startParts(status))
  return <StartStep parts={parts} onDone={onDone} />
}
