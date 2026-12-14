// Fails when a staged file is over MAX_TOKENS, and tells the agent why and how to split it.
// Why: agents read whole files into context; big files cost context on every edit
// and usually mix several jobs. Replaces the old "keep every file under 500 lines" rule.
// Tokens are estimated as bytes / 4.
// Usage: node scripts/checks/file-tokens.mjs            (staged blobs)
//        node scripts/checks/file-tokens.mjs <paths...> (given files; lint-staged
//        passes absolute paths after stashing unstaged changes)
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { relative } from "node:path";

const MAX_TOKENS = 5000;
const BYTES_PER_TOKEN = 4;

// Lockfiles, migrations, generated snapshots and binary assets are exempt.
const EXEMPT = [
  /(^|\/)package-lock\.json$/,
  /^drizzle\//,
  /_snapshot\.json$/,
  /\.(db|sqlite|png|jpe?g|gif|webp|ico|svg|mp4|webm|woff2?|ttf|pdf)$/i,
];

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);

const paths = process.argv.slice(2);
const files = paths.length
  ? paths.map((path) => ({
      path: relative(process.cwd(), path),
      bytes: statSync(path).size,
    }))
  : git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").map(
      (path) => ({
        path,
        bytes: Number(
          execFileSync("git", ["cat-file", "-s", `:${path}`], {
            encoding: "utf8",
          }).trim()
        ),
      })
    );

const tooBig = files
  .filter(({ path }) => !EXEMPT.some((pattern) => pattern.test(path)))
  .map(({ path, bytes }) => ({
    path,
    tokens: Math.ceil(bytes / BYTES_PER_TOKEN),
  }))
  .filter(({ tokens }) => tokens > MAX_TOKENS);

if (tooBig.length === 0) process.exit(0);

const adviceFor = (path) => {
  if (/\.test\.tsx?$/.test(path))
    return "Split by behaviour: one test file per feature or scenario group, named for what it covers. Move shared setup into a fixture beside the tests (inside the module's tests/ folder for a module).";
  if (/^app\/routes\//.test(path))
    return "Move data and business rules out of the route into a deep module in app/modules/<name>/ (read app/modules/README.md; copy app/modules/example/). Keep the loader and action as thin calls into the module's entry point. Move large UI pieces into components the route imports.";
  if (/^app\/modules\/[^/]+\/lib\//.test(path))
    return "Split the implementation into several files inside the same lib/ folder, one per concern. Callers keep importing the module's entry point, so nothing outside the module changes.";
  if (/^app\/modules\/[^/]+\/[^/]+\.tsx?$/.test(path))
    return "An entry point should be small. Move the implementation into lib/ and keep only the public functions here, or expose a second small entry point.";
  if (/\.(md|mdx)$/.test(path))
    return "Split by top-level heading into separate files and leave a one-line pointer to each in the original.";
  if (/\.tsx?$/.test(path) || /\.m?js$/.test(path))
    return "Split by concern: group the functions that change together into their own file and import them. Prefer several small files over one file with sections.";
  return "Split the file by its natural sections into smaller files.";
};

console.error(
  `\nFile size check failed: ${tooBig.length} staged file(s) over ${MAX_TOKENS} tokens (estimated as bytes / ${BYTES_PER_TOKEN}).\n`
);
console.error(
  "Why: an agent must read a whole file into its context to change any part of it. Past this size that costs context and attention on every edit, and a file this big is usually doing several jobs. The goal is files an agent can read alone and understand, so split by concern; a cut that only gets under the limit (part1/part2, stripped comments, denser lines) passes the check and misses the point.\n"
);
for (const { path, tokens } of tooBig) {
  console.error(`  ${path}: ~${tokens} tokens`);
  console.error(`    How to split: ${adviceFor(path)}\n`);
}
console.error(
  "Split each file until every part is under the limit, run `npm run check`, stage the new files, and commit again. Do not bypass with --no-verify.\n"
);
process.exit(1);
