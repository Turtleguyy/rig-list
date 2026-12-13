// Browser tests: builds the app, serves it with `next start` on a free port,
// drives it in headless Chrome at phone size against the live Supabase
// project (like test:db), and cleans up every user and list it made.
//
//   npm run test:e2e                     build, then run every scenario
//   npm run test:e2e -- --no-build       reuse the last build
//   npm run test:e2e -- regressions      run only scenarios whose file name matches
//
// Needs .env.local (or the same variables in the environment) and Google
// Chrome installed. E2E_CHROME_PATH points at another Chromium-based browser.
// Screenshots go to test-results/e2e/ (gitignored).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { createHarness } from "./helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const args = process.argv.slice(2);
const skipBuild = args.includes("--no-build");
const filters = args.filter((a) => !a.startsWith("--"));

for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"]) {
  if (!process.env[name]) {
    console.error(`${name} is not set. Fill in .env.local (see .env.example).`);
    process.exit(1);
  }
}

const scenarios = readdirSync(here)
  .filter((f) => f.endsWith(".e2e.mjs"))
  .filter((f) => filters.length === 0 || filters.some((x) => f.includes(x)))
  .sort();
if (!scenarios.length) {
  console.error(`No scenario matches ${filters.join(", ")}.`);
  process.exit(1);
}

const next = join(root, "node_modules", ".bin", "next");

if (!skipBuild) {
  console.log("Building…");
  // No product analytics from test runs: the browser bundle gets no key.
  const build = spawnSync(next, ["build"], {
    cwd: root,
    env: { ...process.env, NEXT_PUBLIC_POSTHOG_KEY: "" },
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
  });
  process.stderr.write(build.stderr ?? "");
  const buildErrors = errorLines(build.stderr ?? "");
  if (build.status !== 0 || buildErrors.length) {
    console.error(build.status !== 0 ? "next build failed." : "next build logged errors:");
    for (const line of buildErrors) console.error(`  ${line}`);
    process.exit(1);
  }
}

const port = Number(process.env.E2E_PORT) || (await freePort());
const base = `http://localhost:${port}`;
// Quick add starts research. Real (paid) runs happen only when asked for:
//   E2E_RESEARCH=1 npm run test:e2e -- research
const serverEnv = { ...process.env, RESEARCH_OFF: process.env.E2E_RESEARCH === "1" ? "0" : "1", ANALYTICS_OFF: "1" };
const server = spawn(next, ["start", "-p", String(port)], {
  cwd: root,
  env: serverEnv,
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});
// The research job's own log lines (timing, tokens, what it wrote) are shown.
server.stdout.setEncoding("utf8");
server.stdout.on("data", (chunk) => {
  for (const line of chunk.split("\n")) if (line.startsWith("research ")) console.log(`[server] ${line}`);
});
// Anything the server logs as an error fails the run, even when every check
// in the browser passed: a page can look right while the server is throwing.
const serverErrors = [];
let pendingErr = "";
server.stderr.setEncoding("utf8");
server.stderr.on("data", (chunk) => {
  process.stderr.write(chunk.replace(/^(?=.)/gm, "[server] "));
  const lines = (pendingErr + chunk).split("\n");
  pendingErr = lines.pop();
  serverErrors.push(...errorLines(lines.join("\n")));
});
const stopServer = () => {
  try {
    process.kill(-server.pid); // the whole process group: next start forks workers
  } catch {
    // already gone
  }
};
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));

let exitCode = 0;
let browser;
try {
  await waitForServer(base);
  browser = await chromium.launch(
    process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : { channel: "chrome" },
  );
  const artifacts = join(root, "test-results", "e2e");
  mkdirSync(artifacts, { recursive: true });

  let passes = 0;
  const failures = [];
  for (const file of scenarios) {
    console.log(`\n${file}`);
    const h = createHarness({ base, browser, artifacts });
    try {
      const { default: scenario } = await import(pathToFileURL(join(here, file)).href);
      await scenario(h);
    } catch (err) {
      h.check(false, `stopped early: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
    } finally {
      await h.cleanup();
    }
    const r = h.results();
    passes += r.passes;
    failures.push(...r.failures.map((f) => `${file}: ${f}`));
  }

  if (pendingErr) serverErrors.push(...errorLines(pendingErr));
  failures.push(...[...new Set(serverErrors)].map((line) => `server logged: ${line}`));

  console.log(`\n${passes} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    exitCode = 1;
  }
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  await browser?.close();
  stopServer();
}
process.exit(exitCode);

/** Lines that report an error, as Next and Node print them. */
function errorLines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(⨯|Error\b|\w*Error:|Unhandled)/.test(line));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, () => {
      const { port: p } = srv.address();
      srv.close(() => resolve(p));
    });
  });
}

async function waitForServer(url) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error("next start exited early (is there a build? try without --no-build)");
    try {
      const res = await fetch(`${url}/login`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server at ${url} didn't come up in 60 s.`);
}
