# Order Desk

Greenfield project for practising a software factory, following Matt Pocock's
"Software Factories for Real Engineers" course, one stage at a time.

There is no app code yet. It gets built through the course stages.

## What is here

- `.agents/skills/`: Matt Pocock's skills, from the course repo at its final
  checkpoint (`add-software-factory-skill`). `.claude/skills` links to it.
  `skills-lock.json` records where each skill came from.
- `factory-scaffold/`: Matt's factory workflows (`.github/workflows/agent-*.yml`)
  and Sandcastle scripts (`.sandcastle/`), copied for reference. **Inactive.**
  They were written for the course app (Cadence) and still contain its steps
  (database migrate and seed, screenshots). Adapt them, then move them to the
  repo root in the factory stage.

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
- Do not move or edit `factory-scaffold/` unless the task says so.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues (`prbhvgupta99-hue/order-desk`), managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.
