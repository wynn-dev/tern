import { join } from "node:path";
import { drainOutbox, resumeOutbox } from "./actions";
import { drainDrafts, resumeDrafts } from "./drafts";
import { classifyPending } from "./ai";
import { startCalendarLoop } from "./calendar";
import { createApp } from "./app";
import { ensureDataDir, loadConfig, setServeAddress } from "./config";
import { openDb, pruneUploads } from "./db";
import { seedDemo } from "./demo";
import { startSyncLoop } from "./sync";
import { dropBackup, startUpdateChecks } from "./update";
import { installedBin } from "../cli/service";

export async function serve(opts: { demo?: boolean; port?: number; host?: string }) {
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
  try {
    // @ts-ignore generated at build time
    assets = (await import("./assets.gen")).assets;
  } catch {
    // dev: served from dist/web on disk
  }

  const app = createApp({ demo, assets });
  const port = opts.port ?? cfg.port;
  const hostname = opts.host ?? cfg.host;
  const server = Bun.serve({ port, hostname, fetch: app.fetch, idleTimeout: 0 });
  setServeAddress({ hostname, port: server.port ?? port });
  console.log(`tern ${demo ? "(demo) " : ""}listening on http://${hostname}:${server.port}`);

  if (!demo) {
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
