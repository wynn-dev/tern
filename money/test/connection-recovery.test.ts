import { describe, expect, test } from "vitest"
import {
  firstSentence,
  ibkrRecovery,
  snaptradeProblem,
  snaptradeRecovery,
} from "@/components/connections/recovery"
import { flexError } from "@/server/ibkr/errors"
import { RELINK } from "@/server/snaptrade/client"

// The fix a broken connection offers is read from the connectors' own
// words, so these use the messages they really produce.
describe("ibkrRecovery", () => {
  const fix = (code: number) => ibkrRecovery(flexError(code, "").message).label

  test("a token only a new one fixes asks for it", () => {
    expect(fix(1012)).toBe("Update token") // expired
    expect(fix(1015)).toBe("Update token") // refused
    expect(fix(1013)).toBe("Update token") // bound to other IP addresses
  })

  test("a query IBKR can't serve asks to fix the query", () => {
    expect(fix(1014)).toBe("Fix query")
    expect(fix(1010)).toBe("Fix query")
  })

  test("waiting is the fix for throttled, blocked and busy", () => {
    expect(fix(1018)).toBe("Retry")
    expect(fix(1025)).toBe("Retry")
    expect(fix(1006)).toBe("Retry")
    expect(fix(1011)).toBe("Retry") // service off: turned on at IBKR
    expect(ibkrRecovery("fetch failed").label).toBe("Retry")
  })

  test("a fix in settings points at IBKR's section", () => {
    expect(ibkrRecovery(flexError(1012, "").message)).toEqual({
      kind: "settings",
      label: "Update token",
      provider: "ibkr",
    })
  })
})

describe("snaptradeRecovery", () => {
  test("refused keys ask for new keys", () => {
    expect(
      snaptradeRecovery(
        "SnapTrade doesn't accept these keys. In SnapTrade's dashboard open API Key…"
      )
    ).toEqual({ kind: "settings", label: "Update keys", provider: "snaptrade" })
  })

  const lost = [
    `SnapTrade's link to Schwab is broken, so Individual isn't up to date. ${RELINK}`,
    `SnapTrade no longer has the brokerage account behind Margin. ${RELINK}`,
    `SnapTrade no longer has the linked account. ${RELINK}`,
  ]

  test("a connection lost in SnapTrade is reconnected there, not retried", () => {
    for (const error of lost)
      expect(snaptradeRecovery(error)).toEqual({
        kind: "elsewhere",
        label: "Reconnect in SnapTrade",
        provider: "snaptrade",
      })
  })

  test("anything else is worth another try", () => {
    expect(snaptradeRecovery("SnapTrade didn't answer").label).toBe("Retry")
    expect(
      snaptradeRecovery(
        "SnapTrade has no such account for these keys. Pick one from the list."
      ).label
    ).toBe("Retry")
  })
})

describe("snaptradeProblem", () => {
  test("a lost connection says so and offers its steps, not a retry", () => {
    expect(
      snaptradeProblem(`SnapTrade no longer has the linked account. ${RELINK}`)
    ).toEqual({
      problem: "Connection lost. Reconnect in SnapTrade",
      fix: { label: "Details", provider: "snaptrade" },
    })
  })

  test("a failed sync leaves the row's Retry (no fix)", () => {
    expect(
      snaptradeProblem("SnapTrade didn't answer. Try again later.")
    ).toEqual({ problem: "Sync failed: SnapTrade didn't answer", fix: null })
  })

  test("refused keys go to the keys", () => {
    expect(
      snaptradeProblem("SnapTrade doesn't accept these keys. Copy them again.")
    ).toEqual({
      problem: "Sync failed: SnapTrade doesn't accept these keys",
      fix: { kind: "settings", label: "Update keys", provider: "snaptrade" },
    })
  })
})

describe("firstSentence", () => {
  test("keeps what's wrong, drops how to fix it", () => {
    expect(firstSentence(flexError(1012, "").message)).toBe(
      "Your IBKR Flex token has expired"
    )
  })

  test("cuts a long sentence", () => {
    const cut = firstSentence("a".repeat(120))
    expect(cut).toHaveLength(90)
    expect(cut.endsWith("…")).toBe(true)
  })
})
