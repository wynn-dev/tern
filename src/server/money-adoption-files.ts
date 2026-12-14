import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import {
  closeSync, constants, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { dataDir } from "./config";

export const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export const root = () => resolve(dataDir());
const userHome = () => process.env.HOME || homedir();
export const defaultHome = () => join(userHome(), ".florin");
export const legacyHome = () => resolve(process.env.FLORIN_HOME || defaultHome());
const mac = process.platform === "darwin";
const label = "io.github.wynn-dev.florin";
export const unit = () => mac ? join(userHome(), "Library", "LaunchAgents", `${label}.plist`)
  : join(process.env.XDG_CONFIG_HOME || join(userHome(), ".config"), "systemd/user/florin.service");

export function directory(path: string, privateOnly = false) {
  const info = stat(path);
  if (!info?.isDirectory() || info.uid !== process.getuid?.() || info.mode & (privateOnly ? 0o077 : 0o022))
    throw new Error(`Money needs an owner-controlled directory (no symlinks): ${path}`);
  return info;
}

export function file(path: string, privateOnly = false) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & (privateOnly ? 0o077 : 0o022))
    throw new Error(`Missing or unsafe Money file: ${path}`);
}

export function flush(path: string) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function atomic(path: string, value: string) {
  const temp = `${path}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temp, value, { mode: 0o600, flag: "wx" });
  flush(temp);
  renameSync(temp, path);
  flush(dirname(path));
}

export function validateHome(home: string, ready = true) {
  directory(home);
  if (stat(join(home, "tern"))) directory(join(home, "tern"), true);
  for (const name of ["config.json", "florin.db", "tern/links.db"]) {
    const path = join(home, name);
    if ((ready && name !== "tern/links.db") || stat(path)) file(path, name === "config.json");
    if (name.endsWith(".db")) {
      for (const suffix of ["-wal", "-shm", "-journal"]) {
        if (stat(path + suffix)) {
          file(path);
          file(path + suffix);
        }
      }
    }
  }
}

export function checkSource(home: string) {
  validateHome(home);
  const source = realpathSync(home) + sep;
  const destination = realpathSync(root()) + sep;
  if (source.startsWith(destination) || destination.startsWith(source) || source.includes(`${sep}.tern-money-`) || stat(join(home, "COMPLETE")))
    throw new Error("Florin and Tern need separate, non-nested data directories.");
}

function servicePort(home: string) {
  if (!stat(unit())) return;
  file(unit());
  const text = readFileSync(unit(), "utf8");
  const setting = (key: string) => {
    if (!text.includes(key)) return;
    const value = mac ? text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1]
      ?.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
      : text.match(new RegExp(`^Environment="${key}=(.*)"$`, "m"))?.[1]
        ?.replaceAll("%%", "%").replace(/\\([\\"])/g, "$1");
    if (!value) throw new Error(`Cannot verify ${key} in the Florin service. Inspect the service settings first.`);
    return value;
  };
  if (resolve(setting("FLORIN_HOME") || defaultHome()) !== home)
    throw new Error("FLORIN_HOME does not match the installed Florin service. Specify the same absolute home.");
  const status = mac
    ? spawnSync("launchctl", ["print", `gui/${process.getuid?.()}/${label}`], { encoding: "utf8", timeout: 5000 })
    : spawnSync("systemctl", ["--user", "show", "florin.service", "-p", "ActiveState,UnitFileState"], { encoding: "utf8", timeout: 5000 });
  const stopped = mac ? status.status !== 0 && /Could not find service/.test(status.stderr)
    : status.status === 0 && /^ActiveState=inactive$/m.test(status.stdout) && /^UnitFileState=disabled$/m.test(status.stdout);
  if (!stopped) throw new Error("Stop and disable the Florin user service first. Tern could not confirm it is offline.");
  return setting("FLORIN_PORT");
}

function offline(address: { path: string } | { host: string; port: number }) {
  return new Promise<void>((resolve, reject) => {
    const socket = createConnection(address);
    const busy = () => {
      socket.destroy();
      reject(new Error("Florin may still be running. Stop it and verify its socket and port before adopting."));
    };
    socket.setTimeout(1500, busy).once("connect", busy).once("error", error => {
      if ((error as NodeJS.ErrnoException).code === "ECONNREFUSED") resolve();
      else busy();
    });
  });
}

function checkCleanupPaths(home: string) {
  const launcher = resolve(userHome(), ".local/bin/florin");
  const paths = [resolve(userHome(), ".local/share/florin"), launcher];
  if (existsSync(launcher)) {
    const binary = realpathSync(launcher);
    const release = dirname(dirname(binary));
    const share = dirname(release);
    if (binary === join(release, "bin/florin") && stat(join(release, "VERSION"))?.isFile() &&
      stat(join(share, "current"))?.isSymbolicLink()) paths.push(share);
  }
  const source = realpathSync(home) + sep;
  for (const path of paths) {
    if ((home + sep).startsWith(path + sep) || (existsSync(path) && source.startsWith(realpathSync(path) + sep)))
      throw new Error("FLORIN_HOME is inside a Florin install/update cleanup tree. Keep the installation intact and move the data home offline before adopting.");
  }
}

export async function preflight(home: string, configHome = home) {
  checkCleanupPaths(home);
  let config;
  try { config = JSON.parse(readFileSync(join(configHome, "config.json"), "utf8")); } catch {}
  if (typeof config?.host !== "string" || !config.host || !Number.isInteger(config.port) || !config.sessionSecret)
    throw new Error("Invalid Florin config.json. Check the original home and version before adopting.");
  const service = servicePort(home);
  if (service && process.env.FLORIN_PORT && service !== process.env.FLORIN_PORT)
    throw new Error("FLORIN_PORT does not match the installed service.");
  const port = Number(service || process.env.FLORIN_PORT || config.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Florin port.");
  const socket = join(home, "tern/service.sock");
  if (stat(socket)) {
    if (!stat(socket)?.isSocket()) throw new Error("Unexpected Florin socket path.");
    await offline({ path: socket });
  }
  await offline({ host: config.host, port });
  return service || process.env.FLORIN_PORT ? port : undefined;
}

const unsupported = "Expected the Florin 0.5.7 schema. Keep your original home; back up and upgrade older Florin first. Do not downgrade newer data.";

export function lockedLedger(ledger: string, links: string, action: () => void) {
  const handles: Database[] = [];
  try {
    for (const path of [ledger, links]) {
      if (path === links && !stat(path)) continue;
      if (!stat(path)?.isFile()) throw new Error("Missing Money ledger. Check the original home.");
      const database = new Database(path, { readwrite: true });
      handles.push(database);
      try {
        database.run("PRAGMA locking_mode=EXCLUSIVE");
        database.run("BEGIN EXCLUSIVE");
      } catch {
        throw new Error("Money database unavailable. Stop all Florin and Tern processes and check the database.");
      }
      if ((database.query("PRAGMA quick_check").get() as { quick_check: string }).quick_check !== "ok")
        throw new Error("Money database integrity check failed. Keep the original data and check your backups.");
      try {
        if (path === ledger) {
          const last = database.query("SELECT name FROM __drizzle_migrations ORDER BY id DESC LIMIT 1").get() as { name: string };
          if (last?.name !== "20261212215638_transaction_identity") throw new Error();
          database.query("SELECT history_after FROM transactions LIMIT 0").all();
        } else database.query("SELECT client, state, grant FROM links LIMIT 0").all();
      } catch { throw new Error(unsupported); }
    }
    for (const handle of handles) {
      handle.run("COMMIT");
      const checkpoint = handle.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number };
      if (checkpoint.busy) throw new Error("Stop all other Money users before taking the snapshot.");
    }
    action();
  } finally {
    for (const handle of handles) handle.close();
  }
}

export function backup(home: string, path: string) {
  mkdirSync(path, { mode: 0o700 });
  for (const name of ["florin.db", "config.json", "tern/links.db"]) {
    const source = join(home, name);
    if (name === "tern/links.db") {
      if (!stat(source)) continue;
      mkdirSync(join(path, "tern"), { mode: 0o700 });
    }
    const target = join(path, name);
    copyFileSync(source, target, constants.COPYFILE_EXCL);
    flush(target);
    flush(dirname(target));
  }
  atomic(join(path, "COMPLETE"), "Florin 0.5.7\n");
}
