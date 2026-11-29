import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../server/api.ts";
import { fixture } from "./support.ts";
import { demoChart } from "../src/demo.ts";
import { applyCheckins, checkinOps, localDate, setCheckin, type CheckinOp } from "../src/domain.ts";

const req = (path: string, method = "GET", body?: unknown) =>
  new Request("https://test.example" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function setup() {
  const store = fixture();
  const r = await api(req("/api/charts", "PUT", { chart: demoChart(), expected: null }), {}, store, "owner");
  return { store, chart: ((await r.json()) as any).chart };
}
const today = localDate();
const send = (store: ReturnType<typeof fixture>, id: string, ops: CheckinOp[], owner = "owner") =>
  api(req(`/api/charts/${id}/checkins`, "POST", { ops }), {}, store, owner);

test("單筆打卡由伺服器合併：兩台裝置先後打卡都保留，重送不會重複", async () => {
  const { store, chart } = await setup();
  const habit = chart.expansions[0][0];
  const once = chart.expansions[0][1];
  // The phone checks in a habit; the computer, still holding the old revision, finishes a task.
  const phone = await send(store, chart.id, [{ key: "0:0", title: habit.title, date: today, on: true }]);
  assert.equal(phone.status, 200);
  const computer = await send(store, chart.id, [{ key: "0:1", title: once.title, date: today, on: true }]);
  const saved = ((await computer.json()) as any).chart;
  assert.deepEqual(saved.checkins["0:0"], [today]);
  assert.equal(saved.doneActions["0:1"], true);
  assert.equal(saved.revision, chart.revision + 2);
  // Replaying the phone's queued op is harmless and does not bump the revision.
  const replay = (await (await send(store, chart.id, [{ key: "0:0", title: habit.title, date: today, on: true }])).json()) as any;
  assert.equal(replay.applied, 0);
  assert.equal(replay.chart.revision, saved.revision);
  assert.deepEqual(replay.chart.checkins["0:0"], [today]);
});

test("單筆打卡：行動已被替換時略過；日期超出範圍、別人的表與錯誤格式會被拒絕", async () => {
  const { store, chart } = await setup();
  const skipped = (await (await send(store, chart.id, [{ key: "0:0", title: "已經換掉的行動", date: today, on: true }])).json()) as any;
  assert.equal(skipped.applied, 0);
  assert.equal(skipped.skipped, 1);
  assert.equal(skipped.chart.checkins["0:0"], undefined);
  const title = chart.expansions[0][0].title;
  assert.equal((await send(store, chart.id, [{ key: "0:0", title, date: "2099-01-01", on: true }])).status, 400);
  assert.equal((await send(store, chart.id, [{ key: "0:0", title, date: "2000-01-01", on: true }])).status, 400);
  assert.equal((await send(store, chart.id, [{ key: "0:0", title, date: today, on: true }], "intruder")).status, 404);
  assert.equal((await send(store, chart.id, [{ key: "9:9", title, date: today, on: true }])).status, 400);
  assert.equal((await send(store, chart.id, [])).status, 400);
  assert.equal((await api(req(`/api/charts/${chart.id}/checkins`), {}, store, "owner")).status, 405);
});

test("取消習慣打卡會移除本期的所有打卡，和勾選框的行為一致", () => {
  let c = demoChart();
  const weekly = c.expansions[0][0];
  c = setCheckin(c, "0:0", "2026-11-20", true);
  c = setCheckin(c, "0:0", "2026-11-26", true);
  c = setCheckin(c, "0:0", "2026-11-28", true);
  const ops = checkinOps(c, "0:0", weekly, "2026-11-28", false);
  assert.deepEqual(ops.map((o) => o.date).sort(), ["2026-11-26", "2026-11-28"]);
  assert.deepEqual(applyCheckins(c, ops).chart.checkins["0:0"], ["2026-11-20"], "older history stays");
  assert.deepEqual(checkinOps(c, "0:0", weekly, "2026-11-28", true), [{ key: "0:0", title: weekly.title, date: "2026-11-28", on: true }]);
});
