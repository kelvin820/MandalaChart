import { test } from "node:test";
import assert from "node:assert/strict";
import { demoChart } from "../src/demo.ts";
import { latestRaid, nightRaid, pillarOpenReview, setCheckin, setDone, toRepair, type Chart } from "../src/domain.ts";

const fresh = (): Chart => ({ ...demoChart(), createdAt: "2026-11-20T00:00:00.000Z", checkins: {}, doneActions: {}, retired: [] });
const WEEK = "2026-11-23"; // Monday; the raid plays Sunday 11-29.

test("新島的夜襲很小：最少 3 次打卡就守得住；一次都沒有就從最安靜的支柱被突破", () => {
  const c = fresh();
  const empty = nightRaid(c, WEEK)!;
  assert.equal(empty.attack, 3);
  assert.equal(empty.held, false);
  assert.equal(empty.needed, 3);
  assert.deepEqual(empty.breached, [0, 1, 2], "at most three fronts break");
  let tended = setCheckin(c, "0:0", "2026-11-24", true);
  tended = setCheckin(tended, "1:0", "2026-11-25", true);
  tended = setCheckin(tended, "2:0", "2026-11-29", true);
  const held = nightRaid(tended, WEEK)!;
  assert.equal(held.fire, 3);
  assert.equal(held.held, true);
  assert.deepEqual(held.breached, []);
  assert.equal(nightRaid(c, "2026-11-09"), null, "no raid before the wish existed");
});

test("攻勢依過去四週的節奏調整（八成），但不超過計畫要求；完成的行動成為防禦塔", () => {
  let c: Chart = { ...fresh(), createdAt: "2026-10-01T00:00:00.000Z" };
  // Ten check-ins in each of the past four weeks.
  for (const w of ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"])
    for (let p = 0; p < 5; p++)
      for (const d of [0, 2]) c = setCheckin(c, `${p}:0`, new Date(Date.parse(w) + d * 86_400_000).toISOString().slice(0, 10), true);
  let week = c;
  for (const d of ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"]) week = setCheckin(week, "0:0", d, true);
  const raid = nightRaid(week, WEEK)!;
  // 80% of 10 is 8; the plan asks for eight weekly habits, so 8 stands.
  assert.equal(raid.attack, 8);
  assert.equal(raid.fire, 5);
  // Pillar 0's weekly habit is already finished, so it stands as a tower too.
  assert.equal(raid.defense, 5 + Math.floor(raid.towers / 4));
  assert.equal(raid.needed, 8 - raid.defense);
  assert.equal(raid.held, false);
  // Pillars 5–7 were never touched, so the tide comes from there first.
  assert.deepEqual(raid.breached, [5, 6, 7]);
  // Twelve more finished one-time actions add three to the defence.
  let built = week;
  for (let p = 0; p < 8; p++) built = setDone(built, `${p}:1`, "2026-11-01", true);
  for (let p = 0; p < 4; p++) built = setDone(built, `${p}:7`, "2026-11-01", true);
  const towers = nightRaid(built, WEEK)!;
  assert.equal(towers.towers, raid.towers + 12);
  assert.ok(towers.defense >= 8);
  assert.equal(towers.held, true);
});

test("輸了只留下待修補：下週在那個支柱打卡就修好，累積不會被拿走", () => {
  const c = fresh();
  assert.deepEqual(toRepair(c, "2026-12-01"), [0, 1, 2]);
  const repaired = setCheckin(c, "1:0", "2026-11-30", true);
  assert.deepEqual(toRepair(repaired, "2026-12-01"), [0, 2]);
  assert.equal(pillarOpenReview(c, 0, "2026-12-01").open.length > 0, true, "the report can offer smaller actions");
});

test("週日 21:00 前看上週的戰報，之後看本週的", () => {
  const c = fresh();
  assert.equal(latestRaid(c, new Date(2026, 10, 29, 20, 59))!.week, "2026-11-16");
  assert.equal(latestRaid(c, new Date(2026, 10, 29, 21, 0))!.week, WEEK);
  assert.equal(latestRaid(c, new Date(2026, 10, 30, 8, 0))!.week, WEEK);
});

test("挑戰模式：從開啟那週起暗潮跟上平常節奏、從所有安靜的支柱進攻、修補要 2 次；之前的週不受影響", async () => {
  const { setChallenge, repairNeed, heldStreak } = await import("../src/domain.ts");
  let c: Chart = { ...fresh(), createdAt: "2026-10-01T00:00:00.000Z" };
  for (const w of ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"])
    for (let p = 0; p < 4; p++) c = setCheckin(c, `${p}:0`, w, true);
  const gentle = nightRaid(c, WEEK)!;
  const hard = setChallenge(c, true, "2026-11-24");
  const raid = nightRaid(hard, WEEK)!;
  assert.equal(raid.challenge, true);
  assert.equal(nightRaid(hard, "2026-11-16")!.challenge, false, "earlier weeks keep their mode");
  assert.ok(raid.attack >= gentle.attack);
  assert.equal(raid.attack, 5, "at least five");
  assert.equal(raid.breached.length, 8, "every quiet pillar is a front");
  assert.equal(repairNeed(hard, "2026-12-01"), 2);
  const once = setCheckin(hard, "4:0", "2026-11-30", true);
  assert.ok(toRepair(once, "2026-12-01").includes(4), "one check-in is not enough in challenge mode");
  assert.ok(!toRepair(setCheckin(once, "4:0", "2026-12-01", true), "2026-12-01").includes(4));
  assert.equal(heldStreak(c, new Date(2026, 11, 1, 9)), 0);
});

test("夥伴火光每週最多 3 份算進防守", () => {
  const c = { ...fresh(), gifts: ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"].map((date, i) => ({ date, by: "g" + i })) };
  const raid = nightRaid(c, WEEK)!;
  assert.equal(raid.gifts, 3);
  assert.equal(raid.defense, 3);
  assert.equal(raid.held, true, "three gifts hold a new island's tide");
});
