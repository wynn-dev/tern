import { join } from "node:path";

export function moneyProcess(root: string, home: string, ...args: string[]) {
  const child = Bun.spawnSync([process.execPath, ...args], {
    env: {
      HOME: root, TERN_HOME: join(root, "tern"), FLORIN_HOME: home,
      XDG_CONFIG_HOME: join(root, "config"), XDG_DATA_HOME: join(root, "data"), TMPDIR: root, PATH: root,
    },
  });
  if (!child.success) throw new Error(child.stderr.toString() || `Money fixture exited ${child.exitCode}`);
  return child.stdout.toString().trim();
}

export function writeLedger(root: string, home: string, sql: string) {
  moneyProcess(root, home, "-e", `
    import { db, closeDatabase } from "./money/src/server/db";
    db().$client.exec(process.argv[1]);
    closeDatabase();
  `, sql);
}
