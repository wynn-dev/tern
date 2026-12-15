const legacyPhrases = [
  "The bank's limit on background fetches was reached; florin tries again at the next sync.",
  "The bank didn't answer properly; florin tries again at the next sync.",
  "Couldn't reach Enable Banking; florin tries again at the next sync.",
  `Couldn't save what the bank sent: the bank sent an amount florin can't read: "`,
  "florin couldn't reach IBKR. Check the internet connection and try again.",
  "IBKR answered with something florin doesn't recognise. Try again later.",
  "Flex Web Service Configuration, generate a new token, and paste it in florin.",
  "IBKR blocked this token for today after too many failed attempts. florin won't try again until tomorrow.",
  "IBKR sent dates in a format florin doesn't read. In the Flex query's General Configuration, set Date Format to yyyyMMdd.",
  "florin couldn't read IBKR's report. Try again later.",
  "Open SnapTrade's dashboard, go to Connections and reconnect the brokerage; florin syncs again on its own once it's fixed.",
  "In SnapTrade's dashboard open API Key, copy the Client ID and Consumer Key again, and paste them in florin.",
  "florin couldn't reach SnapTrade. Check the internet connection and try again.",
  "SnapTrade or the brokerage is busy right now. florin tries again tomorrow, or use Sync now later.",
]

export function connectorError(message: string | null) {
  if (!message?.includes("florin")) return message
  if (message.startsWith("IBKR now reports account "))
    return message.replace(", but florin keeps it in ", ", but Money keeps it in ")
  for (const phrase of legacyPhrases)
    message = message.replaceAll(phrase, phrase.replace("florin", "Money"))
  return message
}
