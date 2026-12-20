// `npm run agent:setup`: readies Order Desk for a factory agent. agent-implement, agent-review and agent-implement-spec
// run it before the agent starts, so this file is the one place that knows what the app needs.
// Order Desk keeps its state in a save file (ADR 0007), so a run gets a fresh one outside the repo and a fixed seed, and
// data/desk.json is never touched. When Order Desk gets a database, migrate and seed it here; the workflows stay as they are.
import { appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const env = {
  ORDER_DESK_SAVE_FILE: join(process.env.RUNNER_TEMP ?? tmpdir(), "order-desk-agent", "desk.json"),
  ORDER_DESK_SEED: process.env.ORDER_DESK_SEED ?? "1",
};
const lines = Object.entries(env).map(([name, value]) => `${name}=${value}`);

// In GitHub Actions, $GITHUB_ENV hands the values to every later step, the agent's included.
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `${lines.join("\n")}\n`);
else console.log("Not in GitHub Actions. To start Order Desk the way an agent run does:");
for (const line of lines) console.log(`  ${line}`);
