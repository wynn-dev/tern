import { loadConfig } from "../../money/src/server/config";
import { databaseCopy, transactionsCsv } from "../../money/src/server/data/export";
import { effectiveTimeZone, getSettings } from "../../money/src/server/data/settings";
import { searchTransactionsForTern } from "../../money/src/server/data/tern-transactions";
import { closeDatabase, db } from "../../money/src/server/db";
import { startJobs, stopJobs } from "../../money/src/server/jobs";
import "../../money/src/server/job-list";
import { watchTransactionIds } from "../../money/src/server/tern/generation";
import { runLedger } from "../../money/src/server/tern/ledger";
import { Links } from "../../money/src/server/tern/links";
import { attachMoney, digest, type Command } from "./florin";
import { startMoneyCompatibility } from "./money-compat";
import { runOwner } from "./money-owner";

type OwnerCommand = Extract<Command, { op: "export" } | { ownerOnly: true }>;

export function openMoney(html: string) {
  if (!html || Buffer.byteLength(html) > 8 * 1024 * 1024) throw new Error("Invalid Money asset");
  const sha256 = digest(html);
  loadConfig();
  const idsChanged = watchTransactionIds();
  const links = new Links();

  const expireViews = () => {
    if (idsChanged()) links.invalidateViews();
  };

  // Not in a ledger transaction: a backup can't run in one, and a provider call may take minutes.
  function owner(client: string, command: OwnerCommand) {
    expireViews();
    const access = links.check(client, command.context);
    if (access.state !== "linked" || access.role !== "owner") return { state: "revoked" };
    if (command.op === "export") return { ...access, file: command.kind === "database" ? databaseCopy() : transactionsCsv() };
    return runOwner(command).then(reply => ({ ...access, ...reply }));
  }

  function run(client: string, command: Exclude<Command, OwnerCommand>) {
    expireViews();
    if (command.op === "status") return { ...links.status(client), sha256 };
    if (command.op === "revoke") return links.revoke(client);
    const access = links.check(client, command.context);
    if (access.state !== "linked") return access;
    if (command.op === "asset") return { ...access, html, sha256 };
    if (command.op === "search") return { ...access, items: searchTransactionsForTern(db(), command.q) };
    if (command.key === "GET /settings" && access.role === "owner") {
      return { ...access, status: 200, data: { ...getSettings(), effectiveTimeZone: effectiveTimeZone() } };
    }
    return { ...access, ...runLedger(command) };
  }

  const detach = attachMoney((client, command) => links.locked<Record<string, unknown> | Promise<Record<string, unknown>>>(() =>
    command.op === "export" || (command.op === "request" && command.ownerOnly) ? owner(client, command)
      : db().transaction(() => run(client, command))), links);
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
