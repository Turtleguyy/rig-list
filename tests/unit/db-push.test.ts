// db:push must hand SUPABASE_DB_URL to the CLI byte-for-byte, even when the
// password contains shell metacharacters. Runs the real script against a fake
// `supabase` binary that prints its arguments.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "db-push-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const fakeCli = join(dir, "supabase");
writeFileSync(fakeCli, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`);
chmodSync(fakeCli, 0o755);

function run(envFile: string, ...args: string[]) {
  return runWithPath(`${dir}:${process.env.PATH}`, envFile, ...args);
}

function runWithPath(path: string, envFile: string, ...args: string[]) {
  const file = join(dir, ".env.test");
  writeFileSync(file, envFile);
  return spawnSync(process.execPath, [`--env-file=${file}`, resolve("scripts/db-push.mjs"), ...args], {
    env: { ...process.env, PATH: path, SUPABASE_DB_URL: undefined },
    encoding: "utf8",
  });
}

describe("db:push", () => {
  it("passes a URL with shell metacharacters through intact", () => {
    // The @ is percent-encoded (URL syntax); the shell characters are not.
    const url = "postgresql://postgres.ref:p%40ss&w0rd;$(touch x)`id`'\"@host.example:5432/postgres";
    // Unquoted on purpose (dotenv allows it); a sourced shell would choke on it.
    const result = run(`SUPABASE_DB_URL=${url}\n`, "--dry-run");
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(["db", "push", `--remote=${url}`, "--dry-run"]);
  });

  it("fails clearly when the URL is missing", () => {
    const result = run("OTHER=1\n");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/SUPABASE_DB_URL is not set/);
  });

  it("says so when the Supabase CLI can't be found", () => {
    const empty = mkdtempSync(join(tmpdir(), "db-push-empty-"));
    try {
      const result = runWithPath(empty, "SUPABASE_DB_URL=postgresql://u:p@h:5432/db\n");
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/supabase CLI not found/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
