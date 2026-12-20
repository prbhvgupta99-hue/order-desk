# Order Desk

Greenfield project for practising a software factory, following Matt Pocock's
"Software Factories for Real Engineers" course, one stage at a time.

There is no app code yet. It gets built through the course stages.

## What is here

- `.agents/skills/`: Matt Pocock's skills, from the course repo at its final
  checkpoint (`add-software-factory-skill`). `.claude/skills` links to it.
  `skills-lock.json` records where each skill came from.
- The factory: Matt's workflows (`.github/workflows/agent-*.yml`) and the
  Sandcastle scripts and prompts they run (`.sandcastle/`). See **Factory** below.

## Commands

TypeScript (strict, ESM, Node 22+), npm, Vitest. Code goes in `src/`, tests
next to it as `*.test.ts`.

- `npm run check`: typecheck, import boundaries, then tests. Run it before you call work done.
- `npm run lint:boundaries`: import rules only (dependency-cruiser).
- `npm run typecheck` / `npm test` / `npm run test:watch`
- `npx tsx <file>.ts` runs a TypeScript file directly.
- `npm run format` / `npm run format:check`: Prettier (`.prettierrc.json`, print width 120).
- Pre-commit hook (`.githooks/pre-commit` → `scripts/pre-commit.ts`, installed by `npm install`): refuses staged files that Prettier would change, or that are over 5,000 tokens (bytes / 4). Split a big file rather than skipping the hook.

## Rules for agents

- Each folder in `src/` is a package, a deep module: see [src/README.md](./src/README.md) before adding a package or importing from one.
- Do not edit `.sandcastle/` or `.github/` unless the task says so.

## Factory

Matt's factory, written for the course app (Cadence). `.sandcastle/` is kept exactly as Matt wrote it, so its
prompts still use Cadence's names. The workflows changed in one place: each calls `npm run agent:setup`
(`scripts/agent-setup.ts`) where Cadence migrated and seeded a database. Matt's comments from
`agent-implement-spec.yml` are in `docs/factory/agent-implement-spec.md`.

### Lookup: what the factory prompts say, and what it means here

| The prompt says                                        | In Order Desk                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `npm run build` must pass                              | `npm run build` runs `npm run check`.                                                                              |
| a deep module under `app/modules/`                     | a package in `src/<name>/`, used through its entry points: read [src/README.md](./src/README.md).                  |
| never inline in a loader; the route comes last         | never inline in `src/http/` or `src/server/`; wire a finished package into the HTTP handler and the page last.     |
| `app/db/schema.ts`, tables, a schema change, migration | the save file (ADR 0007, `DESK_SAVE_VERSION` in `src/desk/desk.ts`). A change to its shape goes first, and loudly. |
| no edits to `.husky/` or `scripts/pre-commit.sh`       | no edits to `.githooks/` or `scripts/pre-commit.ts`, and no `--no-verify`.                                         |
| `purchases.created_at`, `courses.instructor_id`        | Cadence course exercises. Nothing here matches them: ignore them.                                                  |
| screenshots of the UI                                  | `npm run agent:setup`, then `npm start`. Order Desk serves its page on http://localhost:3000 (`PORT` changes it).  |

When Order Desk gets a database, migrate and seed it in `scripts/agent-setup.ts` and update this table.

### Setup in GitHub (once)

- Secrets: `CLAUDE_CODE_OAUTH_TOKEN` (the agent's auth) and `FACTORY_PAT` (a fine-grained token on this repo).
- The trigger labels, which no workflow can create: `agent:explore`, `agent:implement`, `agent:review`,
  `agent:implement-spec`. The comments at the top of each workflow give the
  `gh label create` line (for `agent:implement-spec`, see `docs/factory/agent-implement-spec.md`).

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues (`prbhvgupta99-hue/order-desk`), managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.
