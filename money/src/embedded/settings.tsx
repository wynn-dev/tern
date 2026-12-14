import { useQuery } from "@tanstack/react-query"
import { queries } from "@/lib/api"
import { QueryState, SkeletonRows } from "@/components/states"
import { SettingsRow, SettingsSection } from "@/components/settings/row"

export function GeneralSettings() {
  const { data } = useQuery(queries.settings())
  return (
    <SettingsSection>
      <SettingsRow title="Budget currency">{data?.currency}</SettingsRow>
      <SettingsRow title="Number format">{data?.locale || "en-GB"}</SettingsRow>
      <SettingsRow title="Time zone">{data?.timeZone}</SettingsRow>
      <p className="py-4 text-sm text-muted-foreground">
        Manage preferences and access in standalone Florin.
      </p>
    </SettingsSection>
  )
}

export function ConnectionsSettings() {
  return (
    <p className="text-sm text-muted-foreground">
      Manage connections, sync accounts and import files in standalone Florin.
    </p>
  )
}

export function RulesSettings() {
  const rules = useQuery(queries.rules())
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        Edit and apply rules in standalone Florin.
      </p>
      <QueryState
        query={rules}
        skeleton={<SkeletonRows rows={3} />}
        error="Couldn’t load rules."
      >
        {(rows) =>
          rows.length ? (
            <ol className="divide-y">
              {rows.map((rule) => (
                <li key={rule.id} className="py-3 wrap-anywhere">
                  <code>{rule.pattern}</code>
                  <p>
                    {[
                      rule.payee,
                      rule.categoryName,
                      rule.transferAccountName &&
                        `Transfer to ${rule.transferAccountName}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p>No rules yet.</p>
          )
        }
      </QueryState>
    </div>
  )
}
