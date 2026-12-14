// Pre-commit checks. Budget: 3 seconds (see .husky/pre-commit).
// lint-staged runs the groups below in parallel and hides unstaged changes,
// so every check sees exactly what is being committed.
// A function task returns the command to run; it is used for whole-project
// checks that must not get the staged file paths appended.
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
  // Tests are not here: `vitest related` on a schema change took the hook to
  // 2.91-3.95 s (1.01 s without it). They run in `npm run check`.
};
