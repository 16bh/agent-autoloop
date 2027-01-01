// Recovering a strict turn must never launch a fallback, adopt another thread, deliver its receipt or repeat work
// after a lock conflict, timeout or uncertain exit. Exercise the persisted worker on Windows as well as Unix.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setup } from "./helpers.ts";
const home = setup("strict");
const { createWorker } = await import("../worker/worker.ts");
const session = "01234567-1234-4567-8901-012345678901";
const other = "01234567-1234-4567-8901-012345678902";
const output = (thread: string) =>
  [
    { type: "thread.started", thread_id: thread },
    { type: "turn.started" },
    { type: "item.completed", item: { type: "agent_message", text: "处理完了" } },
    { type: "turn.completed" },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n");
let run = 0;
for (const [name, stdout, code, why] of [
  ["locked", "", 1, undefined],
  ["different", output(other), 0, undefined],
  ["two turns", output(session) + "\n" + output(session), 0, undefined],
  ["unknown exit", output(session), null, undefined],
  ["timeout", "", 143, "timeout"],
  ["ok", output(session), 0, undefined],
] as const)
  test("strict resume after restart: " + name, async () => {
    run++;
    const dir = join(home, "worker", "runs", run + "-1");
    mkdirSync(dir, { recursive: true });
    const job = {
      run,
      token: "test",
      session,
      agent: { use: "codex-strict", access: "read", program: join(home, "missing") },
      rule: { name: "strict", cwd: home },
    };
    writeFileSync(
      join(dir, "entry.json"),
      JSON.stringify({ run, token: "test", job, session, resume: session, turn: 1, repairs: 0, why }),
    );
    writeFileSync(join(dir, "stdout-1.log"), stdout);
    writeFileSync(
      join(dir, "stderr-1.log"),
      "thread/resume failed: thread " + session + " already has an active writer (code -32600)",
    );
    if (code !== null) writeFileSync(join(dir, "exit-1"), String(code));
    const results: any[] = [];
    const worker = createWorker({
      name: "local",
      hub: {
        async work() {
          return { job: null, cancel: [] };
        },
        async started() {
          throw Error("unexpected start");
        },
        async result(_id, _token, body) {
          results.push(body);
          return { rejected: [] };
        },
      },
    });
    await worker.tick();
    assert.equal(results.length, 1);
    const [r] = results;
    assert.equal(r.outcome, name === "ok" ? "done" : "cancelled");
    assert.equal(r.session, session);
    if (name === "locked") assert.match(r.error, /占用/);
    if (name === "timeout") assert.match(r.error, /分钟/);
    if (name !== "ok") assert.doesNotMatch(r.summary, /处理完了/);
    await worker.tidy();
  });

test("strict and ordinary launches carry identical permissions; names and switches cannot select another thread", async () => {
  const strict = (await import("../plugins/codex-strict/agent.ts")).default;
  const base = (await import("../plugins/codex/agent.ts")).default;
  for (const access of ["read", "edit", "full"] as const) {
    const turn = {
      program: "codex",
      prompt: "test",
      session,
      resume: session,
      cwd: home,
      folder: home,
      contextFile: "",
      access,
    };
    const args = strict.command(turn);
    assert.deepEqual(args, base.command(turn));
    assert.deepEqual(args.slice(1, 3), ["exec", "resume"]);
    assert.equal(args.at(-2), session);
    assert.throws(() => strict.command({ ...turn, resume: "--last" }), /编号/);
  }
});

test("strict Codex reports a confirmed usage limit with its reset time instead of blocking", async () => {
  run++;
  const dir = join(home, "worker", "runs", run + "-1");
  mkdirSync(dir, { recursive: true });
  const job = {
    run,
    token: "test",
    session,
    agent: { use: "codex-strict", access: "read", program: join(home, "missing") },
    rule: { name: "strict", cwd: home },
  };
  const message =
    "You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 10th, 2026 1:26 AM.";
  const stdout = [
    { type: "thread.started", thread_id: session },
    { type: "turn.started" },
    { type: "error", message },
    { type: "turn.failed", error: { message } },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n");
  writeFileSync(
    join(dir, "entry.json"),
    JSON.stringify({ run, token: "test", job, session, resume: session, turn: 1, repairs: 0 }),
  );
  writeFileSync(join(dir, "stdout-1.log"), stdout);
  writeFileSync(join(dir, "exit-1"), "1");
  const results: any[] = [];
  const worker = createWorker({
    name: "local",
    hub: {
      async work() {
        return { job: null, cancel: [] };
      },
      async started() {
        throw Error("unexpected start");
      },
      async result(_id, _token, body) {
        results.push(body);
        return { rejected: [] };
      },
    },
  });
  await worker.tick();
  assert.equal(results.length, 1);
  const [r] = results;
  assert.equal(r.outcome, "failed");
  assert.equal(r.session, session);
  assert.match(r.error, /usage limit/);
  assert.equal(r.limitedUntil, new Date(2026, 11, 10, 1, 26).toISOString());
  await worker.tidy();
});

test("a withheld busy session never launches even after journal recovery", async () => {
  run++;
  const dir = join(home, "worker", "runs", run + "-1");
  mkdirSync(dir, { recursive: true });
  const job = {
    run,
    token: "test",
    session: null,
    sessionBusy: true,
    context: {},
    agent: { use: "codex-strict", access: "read", program: join(home, "missing") },
    rule: { name: "strict", cwd: home },
  };
  writeFileSync(
    join(dir, "entry.json"),
    JSON.stringify({ run, token: "test", job, prompt: "go", session: other, resume: null, turn: 0, repairs: 0 }),
  );
  const results: any[] = [];
  const worker = createWorker({
    name: "local",
    hub: {
      async work() {
        return { job: null, cancel: [] };
      },
      async started() {
        throw Error("unexpected start");
      },
      async result(_id, _token, body) {
        results.push(body);
        return { rejected: [] };
      },
    },
  });
  await worker.tick();
  assert.equal(results[0]?.outcome, "cancelled");
  assert.match(results[0].error, /占用/);
  assert.equal(results[0].session, undefined);
  await worker.tidy();
});

test("strict resume requires an explicit quota reset on the failed turn before any work", async () => {
  const strict = (await import("../plugins/codex-strict/agent.ts")).default;
  const message = "You’ve hit your usage limit. Try again at Dec 10th, 2026 1:26 AM.";
  const failed = (message: string) => ({ type: "turn.failed", error: { message } });
  for (const events of [
    [failed("You’ve hit your usage limit. Try again later.")],
    [failed("You’ve hit your usage limit. Try again at 99:88 AM.")],
    [failed("network error"), { type: "error", message }],
    [{ type: "item.started", item: { type: "command_execution" } }, failed(message)],
    [failed(message), failed(message)],
  ]) {
    const stdout = [{ type: "thread.started", thread_id: session }, { type: "turn.started" }, ...events]
      .map((event) => JSON.stringify(event))
      .join("\n");
    const seen = strict.read(stdout, 1, "");
    assert.ok(seen.error);
    assert.ok(!("limitedUntil" in seen), stdout);
  }
});
