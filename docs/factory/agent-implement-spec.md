# agent-implement-spec.yml: Matt's comments

Matt's comments from `.github/workflows/agent-implement-spec.yml`, moved here word for word so the workflow fits the
pre-commit size limit (5,000 tokens). No step changed. Each section names the line the comment sat above.
Shell comments inside `run:` blocks stayed in the workflow.

## Header (top of the file)

```text
# ═══════════════════════════════════════════════════════════════════════════
# THE WHOLE FACTORY, IN ONE FILE
#
# Everything before this ran once, on one ticket, because a person put a label
# on it. This one takes a *spec*, turns it into a queue of tickets, and then
# works the queue on its own until there is nothing left in it — and if nobody
# ever labels anything, a clock starts it anyway.
#
# There are two loops here, and they are different loops. Keep them apart in
# your head while you read:
#
#   LOOP ONE — DECOMPOSE.  Runs once per spec. An agent reads the spec issue
#     and writes the queue: N child issues, ordered, each with a "Done when"
#     a reviewer can check. Nothing is built. The output is tickets.
#
#   LOOP TWO — CHAIN.  Runs once per ticket. Take the frontier ticket — the
#     lowest open position whose dependencies are all closed — build it, open
#     a draft PR, then start this workflow again. Finishing one ticket is what
#     triggers the next. That is the chain, and it is four lines at the bottom
#     of this file.
#
# THE SHAPE, AS A PICTURE
#
#   label / cron / self-dispatch
#             │
#             ▼
#        ┌─────────┐   no queue yet    ┌───────────┐
#        │ survey  ├──────────────────►│ decompose │──┐
#        └────┬────┘                   └───────────┘  │
#             │ queue has a frontier ticket           │
#             ▼                                       │
#        ┌───────────┐                                │
#        │ implement │ ──► draft PR ──► agent:review  │
#        └─────┬─────┘                                │
#              │                                      │
#              ▼                                      ▼
#        ┌───────────────────────────────────────────────┐
#        │ chain: gh workflow run (this file, again)     │
#        └───────────────────────────────────────────────┘
#
#   `survey` runs every time and decides which of the two loops this run is.
#   The workflow has no memory between runs; the queue on GitHub is the state.
#   That is the trick — the issues are the program counter.
#
# WHAT IT IS POINTED AT: ADMIN PLATFORM ANALYTICS
#
#   The spec this was built for is the admin platform analytics rollup: revenue
#   and enrolment reporting for the whole platform, over a date range, over the
#   `purchases`, `refunds`, `courses` and `enrollments` tables that are already
#   there. Per-course revenue net of refunds, per-instructor rollups, and a
#   month-by-month trend, read by an admin and nobody else.
#
#   ⚠ `purchases.created_at` and `courses.instructor_id` have NO INDEX, and
#   this workflow is not allowed to add one. Every date-ranged report the queue
#   builds is therefore a full scan, and it gets slower with every seeded row.
#   That is not an oversight and it is not yours to tidy up: the slow-query
#   detector later in this section is supposed to find it, file its own ticket
#   about it, and hand that ticket back to this same queue. Fix it now and you
#   have nothing for the detector to find. The prompt below says so to the
#   agent, in as many words.
#
# WHAT IT NEEDS
#
#   secrets.CLAUDE_CODE_OAUTH_TOKEN — the agent's auth token. Both agents are
#                               Sandcastle scripts in
#                               .sandcastle/agent-workflows/implement-spec/.
#   secrets.FACTORY_PAT       — a fine-grained PAT on this repository with
#                               Issues, Pull requests, Contents, Workflows and
#                               Actions, all read/write. Every step that talks
#                               to GitHub uses it, and only those steps: no
#                               agent step, and no step that runs code an
#                               agent wrote, has it in its environment.
#
#                               That keeps it out of the agent's way, not out
#                               of its reach: the agent shares a machine with
#                               the later PAT steps, unsandboxed. The real
#                               defence is who can reach the agent at all —
#                               collaborator-only issues and comments, and
#                               labels only a collaborator can apply.
#
#                               Why one token for everything? Simplicity, and
#                               because two hops need it anyway. The draft PR:
#                               by default the built-in GITHUB_TOKEN may not
#                               open one. The `agent:review` label: one applied
#                               with the built-in token lands, and starts no
#                               workflow, so the reviewer would never wake.
#                               Once a PAT has to be in the room, every other
#                               call may as well be the same PAT.
#   secrets.GITHUB_TOKEN      — supplied by Actions, and used for the checkout
#                               and nothing else. `permissions:` shrinks it to
#                               match.
#   The `agent:implement-spec` label. A fresh clone of this repository does
#     not have it, and no workflow can create the label that starts it. Create
#     it once (the cron and the button need no label):
#       gh label create "agent:implement-spec" --color 5319E7 \
#         --description "Work this spec through the implement-spec queue"
# ═══════════════════════════════════════════════════════════════════════════
```

## Above `issues:`

```text
# 1. A person opens the queue by labelling the spec issue.
```

## Above `schedule:`

```text
# 2. The clock. Every fifteen minutes it looks at the queue and moves it on
#    one ticket, whether or not anyone asked. This is the trigger that makes
#    the factory a thing that runs rather than a thing you run: the queue
#    drains overnight and you read pull requests in the morning.
#
#    Two honest caveats, because they will bite you on the day:
#      • GitHub schedules are best-effort. A `*/15` cron on a busy hour can
#        land several minutes late, and the top of the hour is the worst slot
#        there is. Do not stand in front of a camera waiting for :00.
#      • GitHub disables scheduled workflows in a repository with no commits
#        for sixty days, and emails the owner. A quiet repo stops on its own.
```

## Above `workflow_dispatch:`

```text
# 3. The button, and the chain. `workflow_dispatch` is how a human starts it
#    without labelling anything — and it is how the `chain` job at the bottom
#    starts the next ticket. One trigger, two callers.
```

## Above `permissions:`

```text
# A ceiling on the GITHUB_TOKEN, which now only checks the code out. Pushing,
# labelling, commenting and dispatching all go through FACTORY_PAT.
```

## Above `concurrency:`

```text
# One run of this workflow at a time, repo-wide, and never cancelled. The queue
# is shared state: two runs at once would both pick the same frontier ticket
# and build it twice. `cancel-in-progress: false` matters just as much — a
# cron tick must not kill a build that is halfway through.
#
# Only the runs that can do something join that group. Every label on every
# issue starts this workflow, and the factory's own labels do too now that
# FACTORY_PAT applies them (`agent:in-progress` when it claims a ticket,
# `agent:blocked` when it parks one). A group holds one running run and one
# waiting run, and a newcomer replaces the one waiting — so those label runs,
# left in the group, could bump the chain's next run out of the queue. Every
# other label gets a throwaway group of its own, and is skipped for free.
```

## Above `survey:`

```text
# ── survey ────────────────────────────────────────────────────────────────
# Reads the queue and decides what this run is. No agent, no checkout of
# consequence — just `gh` and `jq`, so it is cheap enough to run every
# fifteen minutes forever.
```

## Job `survey`, above `if: >-`

```text
# Label runs are filtered here; cron and dispatch runs carry no label and
# fall through.
```

## Job `survey`, above `mode: ${{ steps.survey.outputs.mode }}`

```text
# 'decompose' | 'implement' | 'drained' | 'no-spec'
```

## Job `survey`, above `GH_TOKEN: ${{ secrets.FACTORY_PAT }}`

```text
# On the job, which is fine here: this job runs `gh` and `jq` and
# nothing else — no checkout, no agent.
```

## Job `survey`, above `REQUESTED_SPEC: ${{ github.event.issue.number || inputs.spec_issue }}`

```text
# Whichever of the three triggers fired, the spec number ends up here.
```

## Job `survey`, above `decompose:`

```text
# ── LOOP ONE: decompose ───────────────────────────────────────────────────
# One spec in, a queue of tickets out. Runs at most once per spec: the
# moment it creates the first `spec:<n>` issue, `survey` will never choose
# this mode again.
```

## Job `decompose`, above `run: |`

```text
# The agent drives the app with it for screenshots and checks. Without
# it here, each run installs it mid-session.
```

## Job `decompose`, above `run: npx tsx .sandcastle/agent-workflows/implement-spec/decompose.ts`

```text
# Reads only. The queue comes back as queue.json, shaped and validated
# by .sandcastle/agent-workflows/implement-spec/decomposition-schema.ts.
```

## Job `decompose`, above `implement:`

```text
# ── LOOP TWO: implement one ticket ────────────────────────────────────────
# Identical in spirit to agent-implement.yml, with one difference that makes
# it a queue rather than a one-off: it closes the ticket it finished, which
# is what lets the next run's `survey` step move the frontier forward.
#
# Like agent-implement.yml, every run pushes to a branch of its own: the run
# id is in the name. A parked ticket that a person puts back in the queue is
# built on a new branch, not pushed onto the one the failed run left.
```

## Job `implement`, above `run: |`

```text
# The agent drives the app with it for screenshots and checks. Without
# it here, each run installs it mid-session.
```

## Job `implement`, above `run: npm run agent:setup`

```text
# `npm run agent:setup` (scripts/agent-setup.ts) readies whatever the app
# needs before an agent works on it. Cadence migrated and seeded a
# database here; Order Desk gets a fresh save file and a fixed seed.
```

## Job `implement`, above `env:`

```text
# Moving the label first is what stops a cron tick that lands during a
# long build from picking the same ticket up again.
```

## Job `implement`, above `env:`

```text
# A run with no commit fails here, so the ticket is parked with
# `agent:blocked` below instead of shipping an empty PR.
```

## Job `implement`, above `GH_TOKEN: ${{ secrets.FACTORY_PAT }}`

```text
# One of the two hops that made FACTORY_PAT necessary: by default
# the built-in GITHUB_TOKEN is not allowed to open a pull request,
# so `gh pr create` with it fails. This step runs nothing the agent
# wrote: it reads the agent's summary as text and hands it to `gh`.
```

## Job `implement`, above `GH_TOKEN: ${{ secrets.FACTORY_PAT }}`

```text
# The other hop that made FACTORY_PAT necessary, and the line the
# whole chain ends on. agent-review.yml triggers on `pull_request: [labeled]`, and
# a label applied with the built-in token does not fire a workflow —
# GitHub suppresses that so a workflow cannot trigger itself. With
# GITHUB_TOKEN the label lands, the run goes green, and the reviewer
# never wakes: the last link in the chain breaks and says nothing.
```

## Job `implement`, above `chain:`

```text
# ── THE CHAIN ─────────────────────────────────────────────────────────────
#
# This is the loop. Four lines of `gh` at the end of a run, starting the same
# workflow again — which surveys the queue afresh, finds the next frontier
# ticket, and builds that one. Nothing schedules the queue and nothing holds
# it in memory. Each run ends by asking for the next.
#
# It runs after either loop: after `decompose`, to start building what was
# just written; after `implement`, to take the next ticket.
#
# It stops when `survey` reports `drained` or `no-spec` — that is, when a run
# looks at the queue and finds nothing to do. The chain has no counter and no
# limit, so an empty queue is genuinely the only brake on it. That is worth
# sitting with before you point this at your own repository.
#
# It re-dispatches after a *failed* ticket too, and that is deliberate: the
# implement job parks a ticket it could not finish with `agent:blocked`, and
# `survey` skips a parked ticket, so the next run moves on to a different one
# instead of rebuilding the failure. Without that filter this `always()` would
# be an infinite retry of the same broken ticket, with a cron on top of it.
```

## Job `chain`, above `GH_TOKEN: ${{ secrets.FACTORY_PAT }}`

```text
# FACTORY_PAT, like every other call in this file — for simplicity,
# not because this hop needs it. `workflow_dispatch` is the one
# event the built-in GITHUB_TOKEN *is* allowed to start (with
# `actions: write`); it is labels and pushes it cannot. One token
# for the whole factory is easier to reason about than two, and
# the draft PR and the `agent:review` label above need the PAT
# anyway. The cost: the PAT
# needs Actions: write for this line.
```
