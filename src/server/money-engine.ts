import { loadConfig } from "../../money/src/server/config";
import { databaseCopy, transactionsCsv } from "../../money/src/server/data/export";
import { effectiveTimeZone, getSettings } from "../../money/src/server/data/settings";
import { searchTransactionsForTern } from "../../money/src/server/data/tern-transactions";
import { closeDatabase, db } from "../../money/src/server/db";
import { startJobs, stopJobs } from "../../money/src/server/jobs";
import "../../money/src/server/job-list";
import { watchTransactionIds } from "../../money/src/server/tern/generation";
import { ledgerRequest } from "../../money/src/server/tern/ledger";
import { Links } from "../../money/src/server/tern/links";
import { attachMoney, digest, type Command } from "./florin";
import { startMoneyCompatibility } from "./money-compat";
import { ownerOperation } from "./money-owner";

export function openMoney(html: string) {
  if (!html || Buffer.byteLength(html) > 8 * 1024 * 1024) throw new Error("Invalid Money asset");
  const sha256 = digest(html);
  loadConfig();
  const idsChanged = watchTransactionIds();
  const links = new Links();

  function run(client: string, command: Command) {
    if (idsChanged()) links.invalidateViews();
    if (command.op === "status") return { ...links.status(client), sha256 };
    if (command.op === "revoke") return links.revoke(client);
    const access = links.check(client, command.context);
    if (access.state !== "linked") return access;
    if (command.op === "asset") return { ...access, html, sha256 };
    if (command.op === "search") return { ...access, items: searchTransactionsForTern(db(), command.q) };
    if (command.op === "export") {
      if (access.role !== "owner") return { state: "revoked" };
      return { ...access, file: command.kind === "database" ? databaseCopy() : transactionsCsv() };
    }
    if (command.path === "/api/settings" && command.method === "GET" && access.role === "owner") {
      return { ...access, status: 200, data: { ...getSettings(), effectiveTimeZone: effectiveTimeZone() } };
    }
    return { ...access, ...ledgerRequest(command.method, command.path, command.body) };
  }

  const detach = attachMoney((client, command) => links.locked<Record<string, unknown> | Promise<Record<string, unknown>>>(() => {
    if (command.op === "request" && command.ownerOnly) {
      if (idsChanged()) links.invalidateViews();
      const access = links.check(client, command.context);
      if (access.state !== "linked" || access.role !== "owner") return { state: "revoked" };
      return ownerOperation(command).then(reply => ({ ...access, ...reply }));
    }
    if (command.op === "export") return run(client, command);
    return db().transaction(() => run(client, command));
  }), links);
  return () => {
    detach();
    links.close();
    closeDatabase();
  };
}

export function startMoney(html: string, ready: () => void) {
  const close = openMoney(html);
  let finance: ReturnType<typeof startMoneyCompatibility> | undefined;
  const stop = () => {
    stopJobs();
    finance?.stop(true);
    close();
  };
  try {
    ready();
    finance = startMoneyCompatibility();
    if (process.env.TERN_MONEY_NO_JOBS !== "1") startJobs();
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}
