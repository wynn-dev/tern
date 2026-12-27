import { expect, test } from "bun:test";

test("Money screen interactions with isolated native controls", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/money-insights.isolated.ts"], {
    cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe",
  });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
});

test("Money charts with isolated native controls", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/money-charts.isolated.ts"], {
    cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe",
  });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
});

test("Money's entry editor with isolated native controls", () => {
  const run = Bun.spawnSync([process.execPath, "test", "./tests/money-editor.isolated.ts"], {
    cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe",
  });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
});
