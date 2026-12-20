// @ts-check
// Deep-module enforcement for dependency-cruiser. See src/README.md.
//
// Each folder in src/ is a package: a DEEP MODULE, a lot of behaviour behind a
// small interface. A package's PUBLIC SURFACE is its ENTRY POINTS: the files at
// the package root (src/<name>/*.ts). Anything in a SUBFOLDER (by convention
// lib/) is private. A package may expose several small entry points; prefer
// that over one barrel file that re-exports everything.
//
// Tests sit next to the code as *.test.ts (AGENTS.md), or in a tests/ subfolder.
// Either way they go through entry points, like any other caller.
//
// Rules that a text scan checks (not imports) live in src/architecture.test.ts.

/** Where packages live. One immediate child folder per package (flat, no nesting). */
const PACKAGES_ROOT = "src";

// --- derived patterns ---------------------------------------------------------
const R = PACKAGES_ROOT;
/** A file inside any package (not the loose files at src/ itself). */
const IN_PACKAGE = `^${R}/[^/]+/`;
/** A package's private internals: anything inside a package subfolder. Root files are entry points. */
const PACKAGE_INTERNALS = `^${R}/[^/]+/[^/]+/`;
/** A test file in package $1: a *.test.ts anywhere in it, or anything in its tests/ folder. */
const TEST_IN_PACKAGE = `^${R}/([^/]+)/(?:tests/|.*\\.test\\.ts$)`;
const TEST_FILE = `(?:/tests/|\\.test\\.ts$)`;

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "entrypoint-boundary-from-app",
      comment:
        "Code outside every package (loose files in src/) may import a package's entry points, but nothing in its subfolders.",
      severity: "error",
      from: { path: `^${R}/`, pathNot: IN_PACKAGE },
      to: { path: PACKAGE_INTERNALS },
    },
    {
      name: "entrypoint-boundary-across-packages",
      comment:
        "A package's own files import each other freely, but reach OTHER packages only through their entry points.",
      severity: "error",
      from: { path: `^${R}/([^/]+)/`, pathNot: TEST_FILE },
      to: { path: PACKAGE_INTERNALS, pathNot: `^${R}/$1/` },
    },
    {
      name: "tests-through-entrypoints",
      comment:
        "Tests use packages through their entry points: never any package's subfolder internals, not even their own (ADR 0006).",
      severity: "error",
      from: { path: TEST_IN_PACKAGE },
      to: { path: PACKAGE_INTERNALS, pathNot: `^${R}/$1/tests/` },
    },
    {
      name: "tests-folder-is-private",
      comment: "A package's tests/ folder is reachable only from tests: nothing else may import fixtures.",
      severity: "error",
      from: { pathNot: TEST_FILE },
      to: { path: `^${R}/[^/]+/tests/` },
    },
    {
      name: "no-circular",
      comment: "No dependency cycles.",
      severity: "error",
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
    },

    // --- Layering: which packages may depend on what ---------------------------
    {
      name: "domain-is-plain-typescript",
      comment:
        "Only server/ and store/ import Node built-ins or npm packages; everything else is plain TypeScript (ADR 0004). Tests may use vitest and node:fs.",
      severity: "error",
      from: { path: IN_PACKAGE, pathNot: [`^${R}/(server|store)/`, TEST_FILE] },
      to: { pathNot: `^${R}/` },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
    },
  },
};
