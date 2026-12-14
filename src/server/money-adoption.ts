import { Database } from "bun:sqlite";
import { chmodSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  atomic, backup, checkSource, defaultHome, directory, file, flush, legacyHome, lockedLedger, preflight, root, stat, unit, validateHome,
} from "./money-adoption-files";

type Transfer = {
  phase: "adopting" | "active" | "releasing" | "released";
  original: string;
  id: string;
  port?: number;
  links: boolean;
};
type State = Transfer | { phase: "new" | "initialized" };

const journal = () => join(root(), "money-adoption.json");
const managed = (state: State) => "original" in state ? join(state.original, `.tern-money-${state.id}`) : join(root(), "money");
const snapshot = (state: Transfer) => join(root(), `money-backup-${state.id}`);
const names = ["config.json", "florin.db", "tern/links.db"];
const conflict = "Money ownership conflict. Keep both homes intact; check tern money status before proceeding.";
const save = (state: State) => atomic(journal(), JSON.stringify(state) + "\n");

function read(): State | undefined {
  if (!stat(journal())) return;
  file(journal(), true);
  let state;
  try { state = JSON.parse(readFileSync(journal(), "utf8")); } catch {}
  if (state?.phase === "new" || state?.phase === "initialized") return { phase: state.phase };
  if (!["adopting", "active", "releasing", "released"].includes(state?.phase) ||
    typeof state.original !== "string" || !isAbsolute(state.original) || !/^[\da-f-]{36}$/.test(state.id))
    throw new Error("Invalid Money ownership record. Preserve the data directories and restore the record before starting.");
  return state;
}

function lock(mode: "IMMEDIATE" | "EXCLUSIVE" | "DEFERRED") {
  mkdirSync(root(), { recursive: true, mode: 0o700 });
  directory(root());
  const path = join(root(), "money-lock.db");
  if (stat(path)) file(path);
  const database = new Database(path, { create: true });
  const close = () => database.close();
  try {
    chmodSync(path, 0o600);
    database.run(`BEGIN ${mode}`);
    database.query("SELECT count(*) FROM sqlite_schema").get();
    return close;
  } catch {
    close();
    throw new Error("Money is in use. Stop Tern and finish other Money commands first.");
  }
}

function hasLegacy() {
  return !!(process.env.FLORIN_HOME || stat(defaultHome()) || stat(unit()));
}

function initialize() {
  if (hasLegacy()) throw new Error("Florin detected. Check FLORIN_HOME and use tern money adopt, not init.");
  if (stat(join(root(), "money")) || readdirSync(root()).some(name => name.startsWith("money-backup-"))) throw new Error(conflict);
  const state = { phase: "new" } as const;
  save(state);
  return state;
}

export function initMoney() {
  const close = lock("EXCLUSIVE");
  try {
    if (read()) throw new Error("Money already has an ownership record. Check tern money status.");
    const path = join(root(), "tern.db");
    if (stat(path)) {
      file(path);
      const database = new Database(path, { readonly: true });
      try {
        if (database.query("SELECT 1 FROM sqlite_schema WHERE name='money_clients'").get() &&
          database.query("SELECT 1 FROM money_clients WHERE context IS NOT NULL LIMIT 1").get())
          throw new Error("Existing Money clients found. Locate the original FLORIN_HOME and use tern money adopt.");
      } finally { database.close(); }
    }
    initialize();
    return "New Money home selected. Restart Tern to initialize it.";
  } finally { close(); }
}

function guarded(state: Transfer, path: string) {
  return stat(path)?.isSymbolicLink() && readlinkSync(path) === managed(state);
}

function active(state: State | undefined, starting = false) {
  if (!state || !(state.phase === "active" || state.phase === "initialized" || (starting && state.phase === "new")))
    throw new Error(moneyStatus());
  const home = managed(state);
  if (process.env.FLORIN_HOME && legacyHome() !== home && !("original" in state && legacyHome() === state.original))
    throw new Error("FLORIN_HOME differs from the Money ownership record. Check tern money status.");
  if (state.phase === "active") {
    directory(state.original);
    directory(join(state.original, "tern"), true);
    if (names.some(name => !guarded(state, join(state.original, name)))) throw new Error(conflict);
    if (state.links && !stat(join(home, "tern/links.db"))) throw new Error(conflict);
    if (state.port && !process.env.FLORIN_PORT) process.env.FLORIN_PORT = String(state.port);
  } else if (stat(defaultHome()) || stat(unit())) throw new Error(conflict);
  if (state.phase === "new") mkdirSync(home, { recursive: true, mode: 0o700 });
  directory(home, true);
  validateHome(home, state.phase !== "new");
  return home;
}

export const moneyHome = () => active(read());

export function acquireMoneyClient() {
  const close = lock("DEFERRED");
  try { return { home: moneyHome(), close }; }
  catch (error) { close(); throw error; }
}

export function acquireMoney(fresh = false) {
  const close = lock("IMMEDIATE");
  try {
    const state = read() ?? (fresh ? initialize() : undefined);
    const home = active(state, true);
    const ready = () => {
      if (state?.phase !== "new") return;
      validateHome(home);
      save({ phase: "initialized" });
    };
    return { home, ready, close };
  } catch (error) { close(); throw error; }
}

export function moneyStatus() {
  const state = read();
  if (!state) return hasLegacy()
    ? `Florin detected. Check ${legacyHome()} and ${unit()}. Stop and disable Florin, stop Tern, then run tern money adopt.`
    : "Money not initialized. For a custom ledger set FLORIN_HOME and run tern money adopt. Only for a new ledger: tern money init.";
  if (!("original" in state)) return `Tern Money: ${managed(state)}. ${state.phase === "new" ? "Restart Tern to finish initialization." : "Initialized."}`;
  const help = {
    adopting: "Keep both services stopped and repeat tern money adopt.",
    releasing: "Keep both services stopped and repeat tern money rollback.",
    active: `Tern owns ${managed(state)}. Do not delete the original data directory: it contains the live ledger. Stop Tern before tern money rollback.`,
    released: "Returned to Florin. Tern Money stays offline until explicit adoption.",
  };
  return `${help[state.phase]} Original: ${state.original}. Private pre-adoption backup: ${snapshot(state)}.`;
}

function transfer(state: Transfer) {
  const adopting = state.phase === "adopting";
  const home = managed(state);
  const files = adopting ? names : names.toReversed();
  for (const name of files) {
    const old = join(state.original, name);
    const current = join(home, name);
    if (adopting === !!guarded(state, old)) {
      if (!adopting && stat(current)) throw new Error(conflict);
      continue;
    }
    if (adopting) {
      if (stat(old)) {
        if (!stat(current)) linkSync(old, current);
        const from = stat(old)!;
        const to = stat(current)!;
        if (!from.isFile() || from.ino !== to.ino || from.dev !== to.dev || from.nlink !== 2) throw new Error(conflict);
        flush(dirname(current));
      } else if (name !== "tern/links.db" || state.links || stat(current)) throw new Error(conflict);
      const temp = join(home, `.guard-${crypto.randomUUID()}`);
      symlinkSync(home, temp);
      renameSync(temp, old);
    } else {
      for (const suffix of ["-wal", "-journal"]) if (stat(old + suffix)?.size) throw new Error(conflict);
      if (stat(current)) renameSync(current, old);
      else if (name === "tern/links.db" && !state.links) unlinkSync(old);
      else throw new Error(conflict);
    }
    flush(dirname(old));
    flush(dirname(current));
  }
  validateHome(adopting ? home : state.original);
  save({ ...state, phase: adopting ? "active" : "released" });
}

function resume(state: Transfer) {
  const home = managed(state);
  directory(state.original);
  directory(join(state.original, "tern"), true);
  directory(home, true);
  directory(join(home, "tern"), true);
  const location = (name: string) => {
    const old = join(state.original, name);
    return guarded(state, old) ? join(home, name) : old;
  };
  for (const name of names) {
    const path = location(name);
    const current = join(home, name);
    if (path !== current && stat(current)) {
      const info = stat(path);
      if (state.phase !== "adopting" || !info?.isFile() || info.nlink !== 2 || info.ino !== stat(current)?.ino ||
        info.dev !== stat(current)?.dev) throw new Error(conflict);
    } else if (name !== "tern/links.db" || state.links || stat(path)) file(path, name === "config.json");
  }
  lockedLedger(location("florin.db"), location("tern/links.db"), () => transfer(state));
}

export async function adoptMoney() {
  const close = lock("EXCLUSIVE");
  try {
    const state = read();
    if (state?.phase === "active") { active(state); return moneyStatus(); }
    if (state?.phase === "adopting") {
      const configHome = guarded(state, join(state.original, "config.json")) ? managed(state) : state.original;
      await preflight(state.original, configHome);
      resume(state);
      return moneyStatus();
    }
    if (state && state.phase !== "released") throw new Error(moneyStatus());
    const original = state?.original || legacyHome();
    if (process.env.FLORIN_HOME && legacyHome() !== original) throw new Error(conflict);
    checkSource(original);
    const port = await preflight(original);
    lockedLedger(join(original, "florin.db"), join(original, "tern/links.db"), () => {
      validateHome(original);
      const links = !!stat(join(original, "tern/links.db"));
      const next: Transfer = { phase: "adopting", original, id: crypto.randomUUID(), port, links };
      backup(original, snapshot(next));
      const home = managed(next);
      mkdirSync(home, { mode: 0o700 });
      mkdirSync(join(home, "tern"), { mode: 0o700 });
      mkdirSync(join(original, "tern"), { mode: 0o700, recursive: true });
      flush(home);
      flush(original);
      save(next);
      transfer(next);
    });
    return moneyStatus();
  } finally { close(); }
}

export function rollbackMoney() {
  const close = lock("EXCLUSIVE");
  try {
    const state = read();
    if (state?.phase === "released") return moneyStatus();
    if (state?.phase === "releasing") resume(state);
    else {
      if (state?.phase !== "active") throw new Error(moneyStatus());
      const home = active(state);
      lockedLedger(join(home, "florin.db"), join(home, "tern/links.db"), () => {
        const next: Transfer = { ...state, phase: "releasing", links: !!stat(join(home, "tern/links.db")) };
        save(next);
        transfer(next);
      });
    }
    return moneyStatus();
  } finally { close(); }
}
