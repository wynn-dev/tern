import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Single } from "@/components/split"
import { ConnectionsSettings } from "@/components/settings/connections"
import { GeneralSettings } from "@/components/settings/general"
import { PayeesSettings } from "@/components/settings/payees"
import { RulesSettings } from "@/components/settings/rules"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { switchItem, switchList } from "@/components/view-switch"
import {
  LedgerConnectionsSettings,
  LedgerGeneralSettings,
  LedgerRulesSettings,
} from "@/embedded/settings"
import { canManage, hostShell } from "@/lib/platform"

const SECTIONS = [
  { value: "general", label: "General" },
  { value: "connections", label: "Connections" },
  { value: "payees", label: "Payees" },
  { value: "rules", label: "Rules" },
] as const

type Section = (typeof SECTIONS)[number]["value"]

/** /settings?section=general|connections|payees|rules */
export const Route = createFileRoute("/_app/settings")({
  validateSearch: (search: Record<string, unknown>): { section?: Section } =>
    SECTIONS.some((s) => s.value === search.section)
      ? { section: search.section as Section }
      : {},
  component: SettingsPage,
})

function SettingsPage() {
  const { section = "general" } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // In Tern the sidebar nests the sections under Settings, so the page is
  // just the chosen one, titled by it. On its own Money switches them here.
  const inTern = hostShell()
  return (
    <Single
      title={
        inTern ? SECTIONS.find((s) => s.value === section)!.label : "Settings"
      }
      name={`settings-${section}`}
      beside={
        !inTern && (
          <Tabs
            value={section}
            onValueChange={(v) =>
              void navigate({
                search: { section: v as Section },
                replace: true,
              })
            }
          >
            <TabsList aria-label="Settings section" className={switchList}>
              {SECTIONS.map((s) => (
                <TabsTrigger
                  key={s.value}
                  value={s.value}
                  className={switchItem}
                >
                  {s.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )
      }
    >
      <div className="max-w-3xl min-w-0 pt-1">
        {canManage() ? (
          <>
            {section === "general" && <GeneralSettings />}
            {section === "connections" && <ConnectionsSettings />}
            {section === "payees" && <PayeesSettings />}
            {section === "rules" && <RulesSettings />}
          </>
        ) : (
          <>
            {section === "general" && <LedgerGeneralSettings />}
            {section === "connections" && <LedgerConnectionsSettings />}
            {section === "payees" && <PayeesSettings />}
            {section === "rules" && <LedgerRulesSettings />}
          </>
        )}
      </div>
    </Single>
  )
}
