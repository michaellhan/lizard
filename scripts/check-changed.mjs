#!/usr/bin/env node
// What to run before pushing to main: a push is live in about 90 seconds and CI's tests finish some 20 minutes later, so a
// test the change breaks turns up after people have it (2026-12-20). Checks only what the change can reach:
//   npm run check:changed            against origin/main: typecheck, lint of the changed files, the unit tests that import them
//   npm run check:changed -- --e2e   also builds the site and runs the browser tests that changed, or all of routes.e2e.ts
// The full suites stay with CI. Exits 1 on the first failure.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).split("\n").filter(Boolean);
const base = git("merge-base", "HEAD", "origin/main")[0];
const files = [...new Set([...git("diff", "--name-only", base), ...git("ls-files", "--others", "--exclude-standard")])].filter((f) => existsSync(f));
const web = files.filter((f) => /^web\/.*\.tsx?$/.test(f)).map((f) => f.slice(4)), e2e = web.filter((f) => f.endsWith(".e2e.ts"));
const run = (what, cmd, args, cwd = ".") => {
  const t = Date.now(); console.log(`\n== ${what}`);
  if (spawnSync(cmd, args, { cwd, stdio: "inherit" }).status !== 0) { console.error(`\nFAILED: ${what}. Fix it before pushing.`); process.exit(1); }
  console.log(`== ok, ${Math.round((Date.now() - t) / 1000)} s`);
};
console.log(`${files.length} files changed since origin/main, ${web.length} of them TypeScript in web/`);
if (web.length) {
  run("typecheck", "npm", ["run", "typecheck"]);
  run("lint", "npx", ["eslint", ...web], "web");
  const src = web.filter((f) => f.startsWith("src/"));
  if (src.length) run("unit tests that import the changed files", "npx", ["vitest", "related", "--run", "--passWithNoTests", ...src], "web");
}
if (files.some((f) => /^scripts\/(pyodide|keyscan)\//.test(f))) run("script tests", "npm", ["run", "test:scripts"]);
if (process.argv.includes("--e2e")) {
  run("build", "npm", ["run", "build"]);
  run("browser tests", "npx", ["playwright", "test", ...(e2e.length ? e2e.map((f) => f.replace(/^e2e\//, "")) : ["routes.e2e.ts"])], "web");
}
console.log("\nChecked. Safe to push.");
