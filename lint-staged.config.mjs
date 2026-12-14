// Pre-commit checks. Budget: 3 seconds (see .husky/pre-commit).
// lint-staged runs the groups below in parallel and hides unstaged changes,
// so every check sees exactly what is being committed.
// A function task gets the staged files and returns the command to run; it is
// used for whole-project checks that must not get file paths appended.
const quote = (files) => files.map((file) => JSON.stringify(file)).join(" ");

export default {
  // Format code, JSON and CSS with Biome (~50x faster than Prettier here).
  "*.{js,jsx,mjs,cjs,ts,tsx,json,jsonc,css}":
    "biome format --no-errors-on-unmatched --files-ignore-unknown=true",
  // Biome does not format markdown the way Prettier does; Prettier keeps it.
  "*.md": "prettier --check",
  "*": "node scripts/checks/file-tokens.mjs",
  // Whole-project typecheck: TypeScript 7 with an incremental cache. Same
  // commands as `npm run typecheck`, called directly to skip npm's startup.
  "*.{ts,tsx,mts,cts}": () => [
    "react-router typegen",
    "node node_modules/typescript-7/bin/tsc --incremental --tsBuildInfoFile node_modules/.cache/tsbuildinfo",
  ],
  // Import boundaries between modules, with a cache (= `npm run lint:boundaries`).
  "app/**/*.{ts,tsx}": () =>
    "depcruise app --cache node_modules/.cache/dependency-cruiser",
  // Only the tests that import a staged file.
  "**/*.{ts,tsx,js,mjs}": (files) =>
    `vitest related --run --passWithNoTests ${quote(files)}`,
};
