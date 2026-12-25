import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Never merged: runs each new heavy-run test against one deliberate break of the real code.
it("fails for every deliberate break", { timeout: 1_500_000 }, () => {
  const names = [...readFileSync("tests/zz-breaks.config.mts", "utf8").matchAll(/\{ name: "([^"]+)"/g)]
    .map((m) => m[1] as string)
    .filter((name) => !name.startsWith("mac-"));
  const run = spawnSync(
    process.execPath,
    ["node_modules/vitest/vitest.mjs", "run", "--config", "tests/zz-breaks.config.mts", "--reporter=default"],
    { encoding: "utf8", maxBuffer: 2 ** 28, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", GITHUB_ACTIONS: "" } },
  );
  const out = run.stdout + run.stderr;
  const failed = [...out.matchAll(/^\s*FAIL\s+\|?([\w-]+)\|?\s+(\S+)(?: > (.*))?$/gm)];
  const rows = names.map((name) => ({
    name,
    tests: failed.filter((m) => m[1] === name).map((m) => m[3] ?? "THE FILE DID NOT RUN"),
  }));
  for (const row of rows) console.info(`BREAK ${row.name}: ${row.tests.length ? row.tests.join(" || ") : "SURVIVED"}`);
  if (out.includes("DID NOT APPLY") || !failed.length) console.info(out.slice(-6000));
  expect(rows.filter((r) => !r.tests.length || r.tests.includes("THE FILE DID NOT RUN"))).toEqual([]);
});
