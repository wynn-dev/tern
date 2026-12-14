import { acquireMoneyClient, adoptMoney, initMoney, moneyStatus, rollbackMoney } from "../server/money-adoption";

export async function moneyCommand(args: string[]) {
  const [action, ...rest] = args;
  if (!rest.length) {
    if (action === "status") return console.log(moneyStatus());
    if (action === "init") return console.log(await initMoney());
    if (action === "adopt") return console.log(await adoptMoney());
    if (action === "rollback") return console.log(await rollbackMoney());
  }
  const lease = acquireMoneyClient();
  try {
    process.env.FLORIN_HOME = lease.home;
    if (action === "token") return (await import("../../money/src/cli/token")).token(rest);
    (await import("../../money/src/cli/tern")).tern(args);
  } finally {
    lease.close();
  }
}
