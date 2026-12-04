import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../server/api.ts";
import { completeStructured } from "../server/llm.ts";
import { fixture } from "./support.ts";
import { demoChart } from "../src/demo.ts";
import {
  generationPrompt,
  generationSchema,
  pillarOpenReview,
  replaceAtom,
  setCheckin,
  SHRINK_SYSTEM,
  goalProgress,
  weeklyReview,
  type Atom,
  type Chart,
} from "../src/domain.ts";

const env = { OPENAI_API_KEY: "test-only-not-a-real-key", OPENAI_MODEL: "test-model" };
const smaller = (n: number): Atom => ({
  title: `先打開課本讀一頁 ${n}`,
  detail: "今天睡前打開課本，只讀一頁。",
  kind: "action",
  criterion: "讀完一頁並在頁角打勾",
  minutes: 5,
  frequency: "daily",
  phase: 1,
  startHere: false,
});
function shrinkInput(c: Chart = demoChart()) {
  return {
    requestId: crypto.randomUUID(),
    operation: "shrink" as const,
    goal: c.goal,
    deadline: c.deadline,
    currentState: c.currentState,
    constraints: c.constraints,
    note: "",
    subGoals: c.subGoals,
    index: 0,
    atom: 2,
    actions: c.expansions[0],
  };
}

test("換小：只針對一項卡住的行動出 prompt，要三個更小的版本", () => {
  const c = demoChart();
  const input = generationSchema.parse(shrinkInput(c));
  const prompt = generationPrompt(input);
  assert.equal(prompt.system, SHRINK_SYSTEM);
  assert.match(prompt.user, new RegExp("卡住的行動：" + c.expansions[0][2].title));
  assert.match(prompt.user, new RegExp(c.subGoals[0].title));
  assert.match(prompt.user, /恰好三個/);
  assert.throws(() => generationSchema.parse({ ...shrinkInput(c), atom: undefined }), "needs the action");
  assert.throws(() => generationSchema.parse({ ...shrinkInput(c), full: true }), "no two-level generation");
});

test("換小：模型的三個選項都放進第一階段、不是第一步；路由驗證後回傳", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ options: [1, 2, 3].map((n) => ({ ...smaller(n), phase: 3, startHere: true })) }) },
          },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;
  try {
    const out = (await completeStructured(generationSchema.parse(shrinkInput()), { NVIDIA_API_KEY: "test-only-not-a-real-key" })) as {
      options: Atom[];
    };
    assert.equal(out.options.length, 3);
    assert.ok(out.options.every((o) => o.phase === 1 && o.startHere === false));
  } finally {
    globalThis.fetch = realFetch;
  }

  const store = fixture();
  const ok = await api(
    new Request("https://t.example/api/generations", { method: "POST", body: JSON.stringify(shrinkInput()) }),
    env,
    store,
    "a",
    async () => ({ options: [smaller(1), smaller(2), smaller(3)] }),
  );
  const job = (await ok.json()) as any;
  assert.equal(job.state, "succeeded");
  assert.equal(job.payload.options.length, 3);
  const bad = await api(
    new Request("https://t.example/api/generations", { method: "POST", body: JSON.stringify(shrinkInput()) }),
    env,
    store,
    "a",
    async () => ({ actions: [] }),
  );
  assert.equal(((await bad.json()) as any).state, "failed", "a wrong shape never reaches the chart");
});

test("換小：替換一項行動，舊打卡移到累積紀錄，其他行動不變", () => {
  let c: Chart = { ...demoChart(), createdAt: "2026-10-01T00:00:00.000Z", checkins: {}, doneActions: {}, retired: [] };
  c = setCheckin(c, "0:2", "2026-10-05", true);
  c = setCheckin(c, "0:2", "2026-10-06", true);
  c.notes = { "0:2": { "2026-10-06": "太難了" } };
  const before = goalProgress(c).checkins;
  const phase = c.expansions[0][2].phase;
  const next = replaceAtom(c, "0:2", smaller(1), "2026-11-30");
  assert.equal(next.expansions[0][2].title, smaller(1).title);
  assert.equal(next.expansions[0][2].phase, phase, "keeps the old phase so it stays in Today");
  assert.equal(next.checkins["0:2"], undefined);
  assert.equal(next.notes["0:2"], undefined);
  assert.equal(goalProgress(next).checkins, before, "accumulation is kept");
  assert.deepEqual(next.retired.at(-1)!.dates, ["2026-10-05", "2026-10-06"]);
  assert.deepEqual(next.expansions[0][3], c.expansions[0][3]);
  assert.equal(replaceAtom(c, "5:9", smaller(1)), c, "unknown action changes nothing");
});

test("卡住的支柱帶出每項行動的位置，讓每項都能單獨換小", () => {
  const c: Chart = { ...demoChart(), createdAt: "2026-10-01T00:00:00.000Z", checkins: {}, doneActions: {}, retired: [] };
  const r = weeklyReview(c, "2026-11-30");
  assert.ok(r.stuck.length > 0);
  for (const p of r.stuck) {
    assert.equal(p.keys.length, p.open.length);
    p.keys.forEach((k, i) => {
      const [pillar, a] = k.split(":").map(Number);
      assert.equal(c.expansions[pillar][a].title, p.open[i]);
    });
  }
  const open = pillarOpenReview(c, 0, "2026-11-30");
  assert.equal(open.keys.length, open.open.length);
});
