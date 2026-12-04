import { test } from "node:test";
import assert from "node:assert/strict";
import { demoChart } from "../src/demo.ts";
import {
  actionNotes,
  advancePhase,
  applyCheckins,
  chartSchema,
  currentPhase,
  extendPhase,
  phaseEnd,
  phaseTurn,
  setCheckin,
  shareSummary,
  todayActions,
  weeklyReport,
  type Chart,
} from "../src/domain.ts";

const base = (): Chart => ({
  ...demoChart(),
  createdAt: "2026-11-01T00:00:00.000Z",
  targetDate: "2027-11-01",
  checkins: {},
  doneActions: {},
  retired: [],
  notes: {},
});

test("心得跟著打卡走：可離線排隊、可修改、取消打卡就一起移除", () => {
  const c = base();
  const title = c.expansions[0][0].title;
  let { chart } = applyCheckins(c, [{ key: "0:0", title, date: "2026-11-20", on: true, note: " 跑了 3 公里 " }]);
  assert.deepEqual(chart.checkins["0:0"], ["2026-11-20"]);
  assert.deepEqual(actionNotes(chart, "0:0"), [{ date: "2026-11-20", text: "跑了 3 公里" }]);
  const again = applyCheckins(chart, [{ key: "0:0", title, date: "2026-11-20", on: true, note: "跑了 3 公里" }]);
  assert.equal(again.applied, 0, "replaying the same note changes nothing");
  chart = applyCheckins(chart, [{ key: "0:0", title, date: "2026-11-20", on: true, note: "改成 4 公里" }]).chart;
  assert.equal(chart.notes["0:0"]["2026-11-20"], "改成 4 公里");
  chart = applyCheckins(chart, [{ key: "0:0", title, date: "2026-11-20", on: false }]).chart;
  assert.equal(chart.notes["0:0"], undefined);
  assert.ok(chartSchema.parse(chart), "still a valid chart");
});

test("階段轉換：第一階段到期才詢問；延長兩週會往後推；進入下一階段後今天的清單換成新行動", () => {
  const c = base();
  const end = phaseEnd(c, 1);
  assert.equal(end, "2026-12-01", "phase one is the first 30 days");
  assert.equal(phaseTurn(c, "2026-11-30"), null);
  const turn = phaseTurn(c, "2026-12-01")!;
  assert.equal(turn.phase, 1);
  assert.equal(turn.next, 2);
  assert.equal(phaseTurn(extendPhase(c), "2026-12-14"), null, "two more weeks");
  assert.ok(phaseTurn(extendPhase(c), "2026-12-15"));
  const moved = advancePhase(c);
  assert.equal(currentPhase(moved, "2026-12-01"), 2);
  const items = todayActions(moved, "2026-12-01", 8);
  // Phase-two actions, plus unfinished one-time actions carried over from phase one.
  assert.ok(items.every((i) => (i.atom.phase ?? 1) === 2 || (i.atom.phase === 1 && i.atom.frequency === "once")));
  assert.ok(items.some((i) => i.atom.phase === 2));
  assert.ok(!items.some((i) => i.atom.phase === 1 && i.atom.frequency !== "once"), "phase-one habits step aside");
  assert.equal(phaseTurn(moved, "2026-12-02"), null, "phase two has its own time");
});

test("週報：週日看本週，其他日子看上週；比較前一週、整體進度增加、心得與接下來的行動", () => {
  let c = base();
  for (const d of ["2026-11-17", "2026-11-18"]) c = setCheckin(c, "0:0", d, true);
  for (const d of ["2026-11-23", "2026-11-25", "2026-11-25"]) c = setCheckin(c, "1:0", d, true);
  c = setCheckin(c, "0:0", "2026-11-26", true);
  c = applyCheckins(c, [{ key: "0:0", title: c.expansions[0][0].title, date: "2026-11-26", on: true, note: "很順" }]).chart;
  const monday = weeklyReport(c, "2026-11-30")!;
  assert.equal(monday.week, "2026-11-23");
  assert.equal(monday.ongoing, false);
  assert.equal(monday.checkins, 3);
  assert.equal(monday.days, 3);
  assert.equal(monday.lastWeek, 2);
  assert.equal(monday.total, 5);
  assert.ok(monday.gained >= 0);
  assert.deepEqual(monday.notes, [{ date: "2026-11-26", title: c.expansions[0][0].title, text: "很順" }]);
  assert.equal(monday.pillars.find((p) => p.pillar === 1)!.count, 2);
  assert.ok(monday.next.length > 0);
  const sunday = weeklyReport(c, "2026-11-29")!;
  assert.equal(sunday.week, "2026-11-23");
  assert.equal(sunday.ongoing, true);
  assert.equal(weeklyReport({ ...base(), createdAt: "2026-11-03T00:00:00.000Z" }, "2026-11-04"), null, "no week behind a new wish");
});

test("分享卡帶一年熱力圖", () => {
  const c = setCheckin(base(), "0:0", "2026-11-20", true);
  const s = shareSummary(c, "2026-11-29");
  assert.equal(s.year.length, 52 * 7 + 7);
  assert.equal(s.year.reduce((a, b) => a + b, 0), 1);
  assert.equal(s.activeDays, 1);
});

test("打卡數量：跟著 op 記錄、週報按行動與單位加總、取消打卡一起移除", () => {
  let c = base();
  const title = c.expansions[0][0].title;
  c = applyCheckins(c, [
    { key: "0:0", title, date: "2026-11-24", on: true, amount: 3, unit: "公里" },
    { key: "0:0", title, date: "2026-11-26", on: true, amount: 4.5, unit: "公里" },
  ]).chart;
  assert.deepEqual(c.amounts["0:0"]["2026-11-26"], [4.5, "公里"]);
  const r = weeklyReport(c, "2026-11-30")!;
  assert.deepEqual(r.amounts, [{ key: "0:0", title, unit: "公里", total: 7.5 }]);
  c = applyCheckins(c, [{ key: "0:0", title, date: "2026-11-26", on: false }]).chart;
  assert.deepEqual(Object.keys(c.amounts["0:0"]), ["2026-11-24"]);
  c = applyCheckins(c, [{ key: "0:0", title, date: "2026-11-24", on: true, amount: 0 }]).chart;
  assert.equal(c.amounts["0:0"], undefined, "zero clears");
});
