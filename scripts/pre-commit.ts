// Pre-commit check, run by .githooks/pre-commit. Checks the STAGED content of each file, not the working tree:
// 1. no file is over MAX_TOKENS (estimated as bytes / 4), so every file fits comfortably in an agent's context;
// 2. Prettier finds nothing to change.
// Must stay fast (well under 3 s): one git call reads every staged blob, one Prettier load checks them all.
import { execFileSync } from "node:child_process";
import * as prettier from "prettier";

const MAX_TOKENS = 5_000;
const BYTES_PER_TOKEN = 4;
/** Generated or vendored files: nobody splits these by hand. */
const SIZE_EXEMPT = [/(^|\/)package-lock\.json$/, /^factory-scaffold\//, /^\.agents\//];

const git = (args: string[], input?: string) => execFileSync("git", args, { input, maxBuffer: 256 * 1024 * 1024 });

const paths = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])
  .toString("utf8")
  .split("\0")
  .filter(Boolean);
if (paths.length === 0) process.exit(0);

/** Every staged blob in one call: `git cat-file --batch` answers "<sha> <type> <size>\n<content>\n" per path. */
function stagedBlobs(): Map<string, Buffer> {
  const out = git(["cat-file", "--batch"], paths.map((p) => `:${p}\n`).join(""));
  const blobs = new Map<string, Buffer>();
  let at = 0;
  for (const path of paths) {
    const headerEnd = out.indexOf(10, at);
    const [, type, size] = out.subarray(at, headerEnd).toString("utf8").split(" ");
    if (type === "missing" || size === undefined) throw new Error(`pre-commit: could not read the staged ${path}`);
    const start = headerEnd + 1;
    blobs.set(path, out.subarray(start, start + Number(size)));
    at = start + Number(size) + 1;
  }
  return blobs;
}

function splitAdvice(path: string): string {
  if (/\.test\.ts$/.test(path)) {
    return [
      "split it by `describe` block into sibling test files (e.g. desk.test.ts -> desk-orders.test.ts, desk-saving.test.ts);",
      "move shared helpers and fixtures into the package's tests/ folder. Keep importing the code through the package's entry points.",
    ].join("\n      ");
  }
  if (/\.ts$/.test(path)) {
    return [
      "move a cohesive part (types, helpers, one concern) into the package's lib/ and import it from the entry point;",
      "re-export what callers need from the entry point, so no caller's imports change. Or give the package another small entry point.",
    ].join("\n      ");
  }
  if (/\.md$/.test(path)) return "split it into several linked documents, one topic each, with a short index.";
  return "split it into smaller files, each with one job.";
}

const blobs = stagedBlobs();
const problems: string[] = [];

const tooBig = [...blobs]
  .filter(([path]) => !SIZE_EXEMPT.some((r) => r.test(path)))
  .map(([path, blob]) => ({ path, tokens: Math.ceil(blob.length / BYTES_PER_TOKEN) }))
  .filter(({ tokens }) => tokens > MAX_TOKENS);
for (const { path, tokens } of tooBig) {
  problems.push(
    `  ${path}: about ${tokens.toLocaleString("en-US")} tokens (bytes / ${BYTES_PER_TOKEN}), over the ${MAX_TOKENS.toLocaleString("en-US")} limit.\n      To fix: ${splitAdvice(path)}`,
  );
}

const unformatted: string[] = [];
await Promise.all(
  [...blobs].map(async ([path, blob]) => {
    const info = await prettier.getFileInfo(path, { ignorePath: ".prettierignore" });
    if (info.ignored || info.inferredParser === null) return;
    const options = (await prettier.resolveConfig(path)) ?? {};
    if (!(await prettier.check(blob.toString("utf8"), { ...options, filepath: path }))) unformatted.push(path);
  }),
);
if (unformatted.length > 0) {
  problems.push(
    `  Not formatted: ${unformatted.sort().join(", ")}\n      To fix: npx prettier --write ${unformatted.join(" ")} && git add ${unformatted.join(" ")}`,
  );
}

if (problems.length > 0) {
  console.error(`pre-commit: commit refused.\n${problems.join("\n")}`);
  process.exit(1);
}
