import { test } from "node:test";
import assert from "node:assert/strict";
import { demoChart } from "../src/demo.ts";
import {
  buildStage,
  checkinDates,
  milestonesBetween,
  pillarNeglected,
  setCheckin,
  setDone,
  weekStart,
  weeklyStreak,
  yearOfCheckins,
} from "../src/domain.ts";

test("建築階段：空地、地基、骨架、半完工、完工", () => {
  assert.deepEqual([0, 0.1, 0.34, 0.5, 0.7, 0.99, 1].map(buildStage), [0, 1, 2, 2, 3, 3, 4]);
});

test("里程碑：第 1、10 次打卡、支柱全部達成、整體四分之一都會慶祝，且只慶祝一次", () => {
  let c = { ...demoChart(), checkins: {}, doneActions: {}, retired: [] };
  const first = setCheckin(c, "0:0", "2026-11-01", true);
  assert.deepEqual(milestonesBetween(c, first), ["第 1 次打卡！累積從這裡開始。"]);
  assert.deepEqual(milestonesBetween(first, setCheckin(first, "0:0", "2026-11-02", true)), []);
  let nine = first;
  for (let d = 2; d <= 9; d++) nine = setCheckin(nine, "0:0", `2026-11-0${d}`, true);
  assert.deepEqual(milestonesBetween(nine, setCheckin(nine, "0:1", "2026-11-09", true)), ["累積第 10 次打卡！"]);
  // Finish every one-time action and fill every habit of pillar 0.
  let full = c;
  c.expansions[0].forEach((a, j) => {
    if (a.frequency === "once" || !a.frequency) full = setDone(full, `0:${j}`, "2026-11-01", true);
    else for (let d = 0; d < 400; d++) full = setCheckin(full, `0:${j}`, new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10), true);
  });
  const earned = milestonesBetween(c, full);
  assert.ok(earned.some((m) => m.includes(c.subGoals[0].title)), "pillar finished");
  // One of eight pillars is 12.5% of the goal: no quarter milestone yet.
  assert.equal(earned.some((m) => m.startsWith("整體進度")), false);
  assert.deepEqual(milestonesBetween(full, full), [], "nothing new, nothing celebrated");
});

test("疏於照顧：兩週沒打卡的支柱長雜草，新支柱有兩週寬限", () => {
  const c = { ...demoChart(), createdAt: "2026-11-01T00:00:00.000Z", checkins: {}, doneActions: {} };
  assert.equal(pillarNeglected(c, 0, "2026-11-10"), false, "grace period");
  assert.equal(pillarNeglected(c, 0, "2026-11-15"), true);
  const tended = setCheckin(c, "0:0", "2026-11-10", true);
  assert.equal(pillarNeglected(tended, 0, "2026-11-23"), false);
  assert.equal(pillarNeglected(tended, 0, "2026-11-24"), true);
  assert.equal(pillarNeglected({ ...c, expansions: {} }, 3, "2026-12-31"), false, "unexpanded pillars are not neglected");
});

test("寬容的週連續：每週 3 天就算達標，休息日不中斷；本週還沒達標不算中斷", () => {
  assert.equal(weekStart("2026-11-29"), "2026-11-23", "Sunday belongs to the week starting Monday");
  assert.equal(weekStart("2026-11-23"), "2026-11-23");
  const dates = [
    "2026-11-09", "2026-11-11", "2026-11-14", // week of 11-09: 3 days
    "2026-11-16", "2026-11-16", "2026-11-18", "2026-11-22", // week of 11-16: 3 distinct days
    "2026-11-24", // this week: 1 day so far
  ];
  assert.deepEqual(weeklyStreak(dates, "2026-11-25"), { weeks: 2, thisWeek: 1, target: 3 });
  assert.deepEqual(weeklyStreak([...dates, "2026-11-25", "2026-11-26"], "2026-11-26"), { weeks: 3, thisWeek: 3, target: 3 });
  assert.equal(weeklyStreak(["2026-11-09", "2026-11-11", "2026-11-14"], "2026-11-25").weeks, 0, "a missed week ends it");
});

test("一年熱力圖：從 52 週前的週一到今天，依日期計次", () => {
  const c = setCheckin(setCheckin(demoChart(), "0:0", "2026-11-28", true), "0:1", "2026-11-28", true);
  const year = yearOfCheckins(checkinDates(c), "2026-11-29");
  assert.equal(year.start, "2025-11-24");
  assert.equal(year.days.at(-1)!.date, "2026-11-29");
  assert.equal(year.days.find((d) => d.date === "2026-11-28")!.count, 2);
  assert.equal(year.days.length, 52 * 7 + 7);
});
