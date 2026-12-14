import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { useLocation } from "@tanstack/react-router"
import { ebQueries } from "@/components/connections/enable-banking/api"
import {
  EnableBankingLinkRow,
  EnableBankingSettings,
  bankingStarted,
} from "@/components/connections/enable-banking/settings"
import {
  IbkrLinkRow,
  IbkrSettings,
  ibkrStarted,
} from "@/components/connections/ibkr/ibkr-settings"
import { ibkrStatusQuery } from "@/components/connections/ibkr/use-ibkr"
import {
  SnapTradeLinkRow,
  SnapTradeSettings,
  snaptradeStarted,
} from "@/components/connections/snaptrade/snaptrade-settings"
import { snaptradeStatusQuery } from "@/components/connections/snaptrade/use-snaptrade"
import { McpSettings } from "@/components/settings/mcp"
import { SettingsSection } from "@/components/settings/row"
import { SkeletonRows } from "@/components/states"

/**
 * Settings › Connections: what florin syncs, one section per kind it has
 * (Banks, Interactive Brokers, SnapTrade), each listing what it feeds; the
 * kinds not set up yet as one "Link" group of single rows; then assistants
 * over MCP. Anchors #enable-banking, #ibkr, #snaptrade and #mcp stay put
 * whichever way a connection shows.
 */
export function ConnectionsSettings() {
  // A link to one connection scrolls to it once the sections above it have
  // loaded and stopped growing.
  const hash = useLocation({ select: (l) => l.hash })
  const bank = useQuery(ebQueries.status())
  const ibkr = useQuery(ibkrStatusQuery())
  const snaptrade = useQuery(snaptradeStatusQuery())
  const loaded = !bank.isPending && !ibkr.isPending && !snaptrade.isPending
  useEffect(() => {
    if (!hash || !loaded) return
    document.getElementById(hash)?.scrollIntoView({ block: "start" })
  }, [hash, loaded])

  if (!loaded) return <SkeletonRows rows={6} />

  // A failed status shows as its section (with Retry), not as "not set up".
  const started = {
    bank: !bank.data || bankingStarted(bank.data),
    ibkr: !ibkr.data || ibkrStarted(ibkr.data),
    snaptrade: !snaptrade.data || snaptradeStarted(snaptrade.data),
  }
  const toLink = !started.bank || !started.ibkr || !started.snaptrade

  return (
    <div className="flex flex-col gap-10">
      {started.bank && <EnableBankingSettings />}
      {started.ibkr && <IbkrSettings />}
      {started.snaptrade && <SnapTradeSettings />}
      {toLink && (
        <SettingsSection
          title={
            started.bank || started.ibkr || started.snaptrade
              ? "Link more"
              : "Link"
          }
        >
          {!started.bank && <EnableBankingLinkRow />}
          {!started.ibkr && <IbkrLinkRow />}
          {!started.snaptrade && <SnapTradeLinkRow />}
        </SettingsSection>
      )}
      <McpSettings />
    </div>
  )
}
