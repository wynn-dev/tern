import { join } from "node:path";
import { existsSync } from "node:fs";
import { drainOutbox, resumeOutbox } from "./actions";
import { drainDrafts, resumeDrafts } from "./drafts";
import { classifyPending } from "./ai";
import { startCalendarLoop } from "./calendar";
import { createApp } from "./app";
import { dataDir, ensureDataDir, loadConfig, setServeAddress } from "./config";
import { openDb, pruneUploads } from "./db";
import { seedDemo } from "./demo";
import { drainRevocations } from "./money";
import { acquireMoney } from "./money-adoption";
import { startSyncLoop } from "./sync";
import { dropBackup, startUpdateChecks } from "./update";
import { installedBin } from "../cli/service";

export async function serve(opts: { demo?: boolean; port?: number; host?: string }) {
  const fresh = !existsSync(join(dataDir(), "tern.db"));
  const cfg = loadConfig();
  const demo = !!opts.demo;
  openDb(demo ? join(ensureDataDir(), "demo.db") : undefined);
  pruneUploads();
  if (demo) seedDemo();
  // sends held for Undo when Tern last stopped
  resumeOutbox(demo);
  // drafts saved here that Gmail doesn't have yet
  resumeDrafts(demo);

  let assets: Record<string, string> | undefined;
  let phoneUpdate: Record<string, string> | undefined;
  let moneyApp = "dist/money/money.html";
  try {
    // @ts-ignore generated at build time
    const gen = await import("./assets.gen");
    assets = gen.assets;
    moneyApp = gen.moneyApp;
    // a build with no update for the iPhone app embeds none; from source, dist/phone-update is read instead
    phoneUpdate = gen.phoneUpdate && Object.keys(gen.phoneUpdate).length ? gen.phoneUpdate : undefined;
  } catch {
    // dev: served from dist/web on disk
  }

  const app = createApp({ demo, assets, phoneUpdate });
  const port = opts.port ?? cfg.port;
  const hostname = opts.host ?? cfg.host;
  const server = Bun.serve({ port, hostname, fetch: app.fetch, idleTimeout: 0 });
  setServeAddress({ hostname, port: server.port ?? port });
  if (!demo) {
    let lease: ReturnType<typeof acquireMoney> | undefined;
    try {
      const html = await Bun.file(moneyApp).text();
      lease = acquireMoney(fresh);
      process.env.FLORIN_HOME = lease.home;
      const { startMoney } = await import("./money-engine");
      const close = startMoney(html, lease.ready);
      process.once("exit", () => { close(); lease?.close(); });
    } catch {
      lease?.close();
      console.warn("Money offline. Run `tern money status` and check its files and finance port. Mail and Calendar are still available.");
    }
  }
  console.log(`tern ${demo ? "(demo) " : ""}listening on http://${hostname}:${server.port}`);

  if (!demo) {
    void drainRevocations();
    setInterval(drainRevocations, 30_000).unref();
    startSyncLoop(() => void classifyPending());
    startCalendarLoop();
    startUpdateChecks();
    // up on the installed binary: the copy of the one before it, kept in case the restart failed, can go
    if (process.execPath === installedBin()) dropBackup(installedBin());
  }

  const stop = async () => {
    server.stop();
    // a send that's going to Gmail finishes first; held ones go after the restart
    await Promise.all([drainOutbox(), drainDrafts()]);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  return server;
}
