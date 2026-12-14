// Fails when a staged file is over MAX_TOKENS, and tells the agent why and how to split it.
// Why: agents read whole files into context; big files cost context on every edit
// and usually mix several jobs. Replaces the old "keep every file under 500 lines" rule.
// Tokens are estimated as bytes / 4.
// Usage: node scripts/checks/file-tokens.mjs            (staged blobs)
//        node scripts/checks/file-tokens.mjs <paths...> (given files; lint-staged
//        passes absolute paths after stashing unstaged changes)
//        node scripts/checks/file-tokens.mjs --all      (every tracked file; npm run check)
//        node scripts/checks/file-tokens.mjs --write-baseline
// Files that were already over the limit when the check landed are listed in
// file-tokens-baseline.json with their size. They may shrink, not grow; a file
// that drops under the limit should be removed from the baseline.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

const MAX_TOKENS = 5000;
const BYTES_PER_TOKEN = 4;
const BASELINE_FILE = new URL("./file-tokens-baseline.json", import.meta.url);

// Lockfiles, migrations, generated snapshots and binary assets are exempt.
const EXEMPT = [
  /(^|\/)package-lock\.json$/,
  /^drizzle\//,
  /_snapshot\.json$/,
  /\.(db|sqlite|png|jpe?g|gif|webp|ico|svg|mp4|webm|woff2?|ttf|pdf)$/i,
];

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);

const args = process.argv.slice(2);
const wholeRepo = args[0] === "--all" || args[0] === "--write-baseline";
const paths = wholeRepo ? git("ls-files", "-z") : args;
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

if (args[0] === "--write-baseline") {
  const baseline = Object.fromEntries(
    tooBig.map(({ path, tokens }) => [path, tokens])
  );
  writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2) + "\n");
  console.log(`Wrote ${tooBig.length} files to the baseline.`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
const failing = tooBig.filter(
  ({ path, tokens }) => !(path in baseline) || tokens > baseline[path]
);

if (failing.length === 0) process.exit(0);

// How to find where to cut, whatever the file type. Printed once.
const FIND_THE_SEAMS = `How to find the seams:
  1. List the file's top-level pieces: functions, components, describe blocks, data blocks.
  2. For each piece, note what it calls and what calls it.
  3. Group the pieces that change together, or that share little with the rest
     of the file. Each group is a candidate new file; the lines between groups
     are the seams.
  4. Cut where the fewest names cross the seam. If a group needs ten imports
     from the rest of the file, that seam is wrong; try another grouping.
  5. Before creating a new home, check whether one exists: app/modules/ already
     holds modules that own some features' logic. Move code into the module
     that owns it instead of making a second copy.`;

// Where the groups go, per kind of file.
const adviceFor = (path) => {
  if (/\.test\.tsx?$/.test(path))
    return "Each top-level describe block, or each group of tests sharing one setup, becomes its own test file named for the behaviour it covers. Setup used by several new files moves into a fixture beside them (in the module's tests/ folder for a module). Tests keep importing entry points only.";
  if (/^app\/routes\//.test(path))
    return "Loader, action and the data rules they use are one group: move them into the module that owns this feature in app/modules/ (create one from app/modules/example/ only if none owns it; read app/modules/README.md), leaving the loader and action as thin calls to its entry point. Each large UI section that takes its own props is another group: move it into a component the route imports.";
  if (/^app\/modules\/[^/]+\/lib\//.test(path))
    return "Each group becomes its own file in the same lib/ folder; files inside a module may import each other freely. Callers keep importing the module's entry point, so nothing outside the module changes.";
  if (/^app\/modules\/[^/]+\/[^/]+\.tsx?$/.test(path))
    return "An entry point holds only the public functions. Move the implementation groups into lib/, or split the public functions into a second small entry point if callers use them separately.";
  if (/^scripts\/seed/.test(path))
    return "Separate data from the code that inserts it: each entity's content (courses, lessons, users and so on) becomes its own data file under scripts/seed/, and seed() becomes a short loop that imports them. Keep the deterministic random generator and the order of calls to it unchanged, so the seeded history stays identical.";
  if (/\.(md|mdx)$/.test(path))
    return "Each top-level heading is a group: move it to its own file and leave a one-line pointer to it in the original.";
  if (/\.(tsx?|m?js)$/.test(path))
    return "Each group becomes its own file next to this one, imported where it is used.";
  return "Each group becomes its own file.";
};

console.error(
  `\nFile size check failed: ${failing.length} file(s) over ${MAX_TOKENS} tokens (estimated as bytes / ${BYTES_PER_TOKEN}), new or grown since the baseline.\n`
);
console.error(
  "Why: an agent must read a whole file into its context to change any part of it. Past this size that costs context and attention on every edit, and a file this big is usually doing several jobs. The goal is files an agent can read alone and understand, so split by concern; a cut that only gets under the limit (part1/part2, stripped comments, denser lines) passes the check and misses the point.\n"
);
console.error(`${FIND_THE_SEAMS}\n`);
for (const { path, tokens } of failing) {
  const was = path in baseline ? ` (baseline ${baseline[path]})` : "";
  console.error(`  ${path}: ~${tokens} tokens${was}`);
  console.error(`    Where the groups go: ${adviceFor(path)}\n`);
}
console.error(
  "Split each file until every part is under the limit, run `npm run check`, stage the new files, and commit again. Do not bypass with --no-verify.\n"
);
process.exit(1);
