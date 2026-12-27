import { MoneyPage } from "@/money/MoneyPage";

/** A Money page opened from Find, over it: Back is Find, as it was, and Money itself stays where you left it. */
export default function FoundMoney() {
  return <MoneyPage standalone />;
}
