import { test } from "node:test";
import assert from "node:assert/strict";
import { demoChart } from "../src/demo.ts";
import { chartSchema, isActiveWish, lastCheckin, setCheckin, setWishStatus, todayAcross, weeklyLoad, type Chart } from "../src/domain.ts";
import { reminderFor } from "../server/push.ts";

const today = "2026-11-29";
function wish(goal: string, updatedAt: string, extra: Partial<Chart> = {}): Chart {
  return { ...demoChart(), id: crypto.randomUUID(), goal, updatedAt, ...extra };
}

test("願望狀態：舊資料預設進行中；暫停、實現、封存都保留紀錄", () => {
  const { status, ...old } = demoChart();
  assert.equal(chartSchema.parse(old).status, "active");
  const paused = setWishStatus(setCheckin(demoChart(), "0:0", today, true), "paused", new Date("2026-11-29T08:00:00Z"));
  assert.equal(paused.status, "paused");
  assert.equal(paused.statusAt, "2026-11-29T08:00:00.000Z");
  assert.deepEqual(paused.checkins["0:0"], [today]);
  assert.equal(isActiveWish(paused), false);
  assert.equal(lastCheckin(paused), today);
  assert.throws(() => chartSchema.parse({ ...paused, status: "deleted" }));
});

test("跨願望的今天：只列進行中的願望，輪流分配，最多六項", () => {
  const a = wish("A", "2026-11-29T10:00:00.000Z");
  const b = wish("B", "2026-11-28T10:00:00.000Z");
  const c = wish("C", "2026-11-27T10:00:00.000Z", { status: "paused" });
  const groups = todayAcross([b, c, a], today);
  assert.deepEqual(groups.map((g) => g.chart.goal), ["A", "B"], "most recent first, paused left out");
  assert.equal(groups.flatMap((g) => g.items).length, 6);
  assert.deepEqual(groups.map((g) => g.items.length), [3, 3]);
  const many = Array.from({ length: 8 }, (_, i) => wish("W" + i, `2026-11-${10 + i}T00:00:00.000Z`));
  const spread = todayAcross(many, today);
  assert.equal(spread.length, 6, "six wishes get one each before anyone gets a second");
  assert.ok(spread.every((g) => g.items.length === 1));
  assert.deepEqual(todayAcross([setWishStatus(a, "done")], today), []);
});

test("總時間預算：多個願望合計超過設定時間時提醒；暫停的不算", () => {
  const a = wish("A", "2026-11-29T10:00:00.000Z", { weeklyHours: 1 });
  const b = wish("B", "2026-11-28T10:00:00.000Z", { weeklyHours: 1 });
  const one = weeklyLoad([a], today);
  assert.equal(one.over, false, "a single wish is checked on its own page");
  assert.ok(one.minutes > 0);
  const both = weeklyLoad([a, b], today);
  assert.equal(both.minutes, one.minutes * 2);
  assert.equal(both.available, 1);
  assert.equal(both.over, both.minutes > 66);
  assert.equal(weeklyLoad([a, setWishStatus(b, "paused")], today).wishes, 1);
});

test("提醒只看進行中的願望", () => {
  const paused = setWishStatus(demoChart(), "paused");
  assert.equal(reminderFor([paused], today), null);
  assert.match(reminderFor([paused, demoChart()], today)!.title, /今天的/);
});
