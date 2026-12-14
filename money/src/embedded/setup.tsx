import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Page } from "@/components/page"
import { CurrencyRow } from "@/components/settings/general"
import { SettingsSection } from "@/components/settings/row"
import { StartStep } from "@/components/setup/steps"
import type { StartParts } from "@/components/setup/steps"
import { SectionError, SkeletonRows } from "@/components/states"
import { queries } from "@/lib/api"
import { canManage } from "@/lib/platform"

/**
 * Standalone florin's first run, inside Tern: Tern's own sign-in replaces the
 * password step, so this is the currency and step 2 (accounts, categories, an
 * assistant). Owners only; the parts that apply are fixed when it opens.
 */
export function EmbeddedSetup() {
  const navigate = useNavigate()
  const owner = canManage()
  const status = useQuery({ ...queries.setup(), staleTime: 0, enabled: owner })
  const settings = useQuery(queries.settings())
  const [parts, setParts] = useState<StartParts | null>(null)
  useEffect(() => {
    if (!owner) void navigate({ to: "/", replace: true })
  }, [owner, navigate])
  useEffect(() => {
    if (!status.data || parts) return
    setParts({
      accounts: status.data.accounts === 0,
      categories: status.data.categoriesReplaceable,
      assistant: status.data.mcpTokens === 0,
    })
  }, [status.data, parts])
  if (!owner) return null
  return (
    <Page title="Set up Money" width="narrow">
      <div className="flex flex-col gap-10 pb-12">
        {status.isError || settings.isError ? (
          <SectionError
            onRetry={() => {
              void status.refetch()
              void settings.refetch()
            }}
          />
        ) : !parts || !settings.data ? (
          <SkeletonRows rows={6} />
        ) : (
          <>
            {!status.data?.currencyFixed && (
              <SettingsSection title="Budget">
                <CurrencyRow settings={settings.data} />
              </SettingsSection>
            )}
            <StartStep
              parts={parts}
              onDone={() => void navigate({ to: "/" })}
            />
          </>
        )}
      </div>
    </Page>
  )
}
