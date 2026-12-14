import { useQuery } from "@tanstack/react-query"
import { queries } from "@/lib/api"
import { QueryState, SkeletonRows } from "@/components/states"
import { SettingsRow, SettingsSection } from "@/components/settings/row"
import { clientCode } from "@/lib/platform"

/** How a ledger-only client gets owner controls: never from inside Money. */
function OwnerOnly({ what }: { what: string }) {
  const code = clientCode()
  if (code)
    return (
      <p className="py-4 text-sm text-pretty text-muted-foreground">
        Only an owner can {what}. To make this device an owner, run{" "}
        <code className="text-foreground select-all">
          tern money owner {code}
        </code>{" "}
        on the computer running Tern.
      </p>
    )
  return (
    <p className="py-4 text-sm text-pretty text-muted-foreground">
      Only an owner can {what}. To make this device an owner, run{" "}
      <code className="text-foreground">tern money list</code> on the computer
      running Tern, then{" "}
      <code className="text-foreground">tern money owner CODE</code> with the
      code listed beside this device&rsquo;s name.
    </p>
  )
}

export function LedgerGeneralSettings() {
  const { data } = useQuery(queries.settings())
  return (
    <SettingsSection>
      <SettingsRow title="Budget currency">{data?.currency}</SettingsRow>
      <SettingsRow title="Number format">{data?.locale || "en-GB"}</SettingsRow>
      <SettingsRow title="Time zone">{data?.timeZone}</SettingsRow>
      <OwnerOnly what="change preferences or export the ledger" />
    </SettingsSection>
  )
}

export function LedgerConnectionsSettings() {
  return (
    <OwnerOnly what="manage bank and broker connections, imports and assistant tokens" />
  )
}

export function LedgerRulesSettings() {
  const rules = useQuery(queries.rules())
  return (
    <div className="space-y-4 text-sm">
      <OwnerOnly what="edit and apply rules" />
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
