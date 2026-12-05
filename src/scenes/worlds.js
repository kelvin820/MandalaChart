import { mountStage } from "./stage.js";
import { makeSound } from "./sound.js";
import { workshops, woods } from "./timber-islands.js";
import {
  actionProgress,
  buildStage,
  chartSchema,
  checkinOps,
  goalProgress,
  isActive,
  isHabit,
  localDate,
  milestonesBetween,
  pillarNeglected,
  periodRhythm,
  latestRaid,
  nightRaid,
  raidTonightPlayed,
  toRepair,
  weekStart,
  setActive,
} from "../domain.ts";
import { makePostcard } from "./postcard.js";
import { accountHeaders, initWorldAccount, readTrial, storeTrial } from "../cloud-client.ts";

const $ = (selector) => document.querySelector(selector);
const route = new URLSearchParams(location.search);
const chartId = route.get("chart");
const trial = route.get("trial") === "1";
const defaultIslandName = "灯火の八咫";
let chart = null;
const colors = [
  "#7e8eb5",
  "#bf9b6a",
  "#8f8abc",
  "#b98e8b",
  "#929fbe",
  "#bb96af",
  "#8da8c0",
  "#c1ad88",
];

const seed = {
  goal: "六個月後，自信完成英文工作簡報",
  pillars: [
    "口語表達",
    "簡報結構",
    "聽力理解",
    "專業詞彙",
    "發音節奏",
    "臨場應答",
    "練習習慣",
    "回饋與調整",
  ].map((name, i) => ({
    name,
    actions: [
      [
        "每週錄製三次三分鐘英文簡報",
        "每天描述一項工作內容",
        "週末練習五分鐘無稿表達",
        "每週和夥伴用英文對談一次",
        "每天用英文摘要一則新聞",
        "每週練習一次開場自我介紹",
        "練習用一句話說明核心觀點",
        "每週回聽錄音，記下三個卡點",
      ],
      [
        "拆解一份優秀簡報的結構",
        "寫出簡報的一句話主旨",
        "為簡報寫下三個關鍵訊息",
        "用一頁呈現問題與解法",
        "每週練習一次兩分鐘開場",
        "為各段落補上轉場句",
        "完成一張結論與建議投影片",
        "計時練習十分鐘完整簡報",
      ],
      [
        "每天聽十分鐘英文演講",
        "每週精聽一段兩分鐘音檔",
        "聽後口頭複述三個重點",
        "整理五個常見提問句型",
        "每週看一次不開字幕的短片",
        "記下聽不懂的連音片段",
        "每週和夥伴練習聽問答",
        "月底重聽第一週音檔",
      ],
      [
        "整理二十個工作常用名詞",
        "每天用三個新詞造句",
        "建立簡報常用動詞清單",
        "每週複習十個已學詞彙",
        "整理五種描述圖表的句型",
        "把一頁中文簡報改成英文",
        "建立個人例句卡片",
        "每週在口說中使用五個新詞",
      ],
      [
        "錄下自我介紹作為起點",
        "每天跟讀一分鐘原聲音檔",
        "標記一段稿件的重音",
        "每週練習五組容易混淆的音",
        "練習在句子重點前停頓",
        "把一段長句拆成短句",
        "每週比較原聲與自己的錄音",
        "請夥伴指出一個聽不清的詞",
      ],
      [
        "列出十個可能被問的問題",
        "為三個難題準備簡短答案",
        "練習一次請對方澄清問題",
        "建立五句爭取思考時間的話",
        "每週安排十分鐘模擬問答",
        "練習承認未知並提出後續步驟",
        "每週練習用例子解釋一個答案",
        "記錄每次問答後的一項改善",
      ],
      [
        "固定週一三五的練習時段",
        "把十分鐘練習排入行事曆",
        "準備一個安靜的錄音角落",
        "每次練習前打開同一份清單",
        "週日選出下一週練習主題",
        "為忙碌日準備兩分鐘版本",
        "每週安排一次完整排練",
        "每週回顧練習安排是否可持續",
      ],
      [
        "邀請一位夥伴提供回饋",
        "建立清晰度與流暢度評分表",
        "每週收集一次具體回饋",
        "每次只選一項問題修正",
        "比較本週與上週的錄音",
        "記錄一次表達順暢的片刻",
        "每月做一次十分鐘模擬簡報",
        "月底調整下一階段的練習計畫",
      ],
    ][i],
    checked: Array(8).fill(false),
    growth: Array.from({ length: 8 }, (_, j) => [1, 0.8, 0.5, 0.2, 0, 1, 0.4, 0][(i + j) % 8]),
    neglected: i === 6,
  })),
};
/** The sample island's raid: a quiet week on the practice pillar lets the tide in there. */
const sampleRaid = {
  week: "",
  fire: 9,
  towers: 12,
  defense: 12,
  attack: 13,
  needed: 1,
  held: false,
  breached: [6],
  fronts: seed.pillars.map((p, i) => ({ pillar: i, title: p.name, fire: i === 6 ? 0 : 1 + (i % 3), breached: i === 6 })),
};
/** Building growth and neglect for every pillar, from the saved chart. */
function growthOf(saved) {
  const now = new Date();
  const today = localDate(now);
  // Breached by the latest raid and not checked in since: lights out until repaired.
  const damaged = raidTonightPlayed(now)
    ? (nightRaid(saved, weekStart(today))?.breached ?? []).filter((p) => !saved.expansions[p].some((_, j) => saved.checkins[p + ":" + j]?.includes(today)))
    : toRepair(saved, today);
  return saved.subGoals.map((_, i) => ({
    growth: saved.expansions[i].map((a, j) => actionProgress(saved, i + ":" + j, a).ratio),
    neglected: pillarNeglected(saved, i, today),
    damaged: damaged.includes(i),
  }));
}
async function chartRequest(url, options) {
  const response = await fetch(url, { ...options, headers: { ...await accountHeaders(), ...options?.headers } });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.chart)
    throw new Error(result?.error || "目前無法讀取或儲存曼陀羅表。");
  return chartSchema.parse(result.chart);
}

async function readWorld() {
  if (chartId === null) return seed;
  const back = $("#backToChart");
  back.hidden = false;
  const status = $("#worldStatus");
  const workspace = $(".workspace");
  workspace.hidden = true;
  status.hidden = false;
  status.textContent = "正在載入你的灯火の八咫…";
  try {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(chartId))
      throw new Error("找不到指定的曼陀羅表。");
    back.href = "/#" + chartId;
    if (!trial) await initWorldAccount();
    const saved = trial ? readTrial() : await chartRequest("/api/charts/" + chartId, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!saved || saved.id !== chartId) throw new Error("找不到這份試用目標。試用表只保留在原本的分頁。");
    if (
      saved.stale.length ||
      saved.subGoals.some((_, i) => !saved.expansions[i])
    )
      throw new Error("請先回曼陀羅表，完成八個支柱的拆解與檢查。");
    chart = saved;
    document.body.classList.add("personal-world");
    status.hidden = true;
    workspace.hidden = false;
    return {
      goal: saved.goal,
      pillars: saved.subGoals.map((p, i) => ({
        name: p.title,
        actions: saved.expansions[i].map((a) => a.title),
        habits: saved.expansions[i].map((a) => isHabit(a) ? a.frequency : null),
        // Habits light up only while checked in for the current day, week, or month.
        checked: saved.expansions[i].map((a, j) =>
          isActive(saved, i + ":" + j, a, localDate()),
        ),
        ...growthOf(saved)[i],
      })),
    };
  } catch (error) {
    status.textContent =
      error instanceof TypeError || error.name === "TimeoutError"
        ? "目前無法載入灯火の八咫，請重新整理後再試。"
        : error.message;
    return null;
  }
}

const data = await readWorld();

let stage;
let selected = 0;
let saving = false;
let auto = false;
const canvas = $("#scene");
let islandName = chart?.islandName ?? "";
let showLabels = true;
let hoveredIsland = -1;
let labelPositions = [];
if (data) {
  $("#goal").textContent = data.goal;
  $("#goal").title = data.goal;
  showIslandName();
}
$("#sample").hidden = data !== seed;

const pillarButtons = (data?.pillars ?? []).map((pillar, index) => {
  const button = document.createElement("button");
  button.type = "button";
  const progress = document.createElement("small");
  button.append(String(index + 1), progress);
  button.onclick = () => choose(index, true);
  return button;
});
$("#pillars").replaceChildren(...pillarButtons);

const labels = (data?.pillars ?? [])
  .map((pillar) => pillar.name)
  .map((name, index) => {
    const label = document.createElement("button");
    label.type = "button";
    const number = document.createElement("small");
    number.textContent = String(index + 1).padStart(2, "0");
    const title = document.createElement("span");
    title.textContent = name;
    title.title = name;
    const progress = document.createElement("small");
    progress.className = "island-progress";
    label.append(number, title, progress);
    label.onclick = () => {
      setGoalList(true);
      choose(index, true);
    };
    label.onpointerenter = () => {
      hoveredIsland = index;
      updateLabels();
    };
    label.onpointerleave = () => {
      hoveredIsland = -1;
      updateLabels();
    };
    return label;
  });
$("#islandLabels").append(...labels);
const labelLines = labels.map(() => {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  $("#islandLabelLines").append(line);
  return line;
});

function updateLabels() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const gap = Math.min(42, width * 0.055);
  const margin = Math.min(78, width * 0.14) / width * 100;
  labels.forEach((label, index) => {
    const [shore, point] = labelPositions[index] ?? [];
    const inView =
      point?.[2] &&
      point[0] > 5 &&
      point[0] < 95 &&
      point[1] > 12 &&
      point[1] < 94;
    label.hidden = !inView || (!showLabels && hoveredIsland !== index);
    const line = labelLines[index];
    line.toggleAttribute("hidden", label.hidden);
    if (label.hidden) return;
    const dx = (point[0] - shore[0]) * width;
    const dy = (point[1] - shore[1]) * height;
    const length = Math.hypot(dx, dy) || 1;
    const x = Math.max(
      margin,
      Math.min(100 - margin, point[0] + (gap * dx * 100) / (length * width)),
    );
    const y = Math.max(
      12,
      Math.min(94, point[1] + (gap * dy * 100) / (length * height)),
    );
    label.style.left = x + "%";
    label.style.top = y + "%";
    label.classList.toggle("active", index === selected);
    line.setAttribute("x1", shore[0]);
    line.setAttribute("y1", shore[1]);
    line.setAttribute("x2", x);
    line.setAttribute("y2", y);
  });
}

function choose(index, focus = false) {
  selected = index;
  const pillar = data.pillars[selected];
  $("#pillarNumber").textContent = String(selected + 1) + " / 8";
  $("#pillarName").textContent = pillar.name;
  pillarButtons.forEach((button, i) =>
    button.setAttribute("aria-pressed", String(i === selected)),
  );
  $("#actions").replaceChildren(
    ...pillar.actions.map((title, i) => {
      const item = document.createElement("li");
      const label = document.createElement("label");
      const check = document.createElement("input");
      const number = document.createElement("span");
      const action = document.createElement("span");
      check.type = "checkbox";
      check.checked = pillar.checked[i];
      check.disabled = saving;
      check.onchange = () => updateCheck(index, i, check);
      number.className = "action-number";
      number.setAttribute("aria-hidden", "true");
      number.textContent = String(i + 1).padStart(2, "0");
      action.textContent = title;
      label.append(check, number, action);
      const habit = pillar.habits?.[i];
      if (habit) {
        const hint = document.createElement("small");
        hint.className = "habit-hint";
        hint.textContent = habitHint(index, i);
        label.append(hint);
      }
      item.append(label);
      return item;
    }),
  );
  updateProgress();
  stage?.select(selected);
  if (focus) stage?.focusIsland(selected);
  updateLabels();
}

const habitLabels = { daily: "每天打卡", weekly: "每週打卡", monthly: "每月打卡" };
/** "每天打卡 · 累積 9/30 次" — the period plus how far the habit has come. */
function habitHint(pillar, action) {
  const habit = data.pillars[pillar].habits?.[action];
  const atom = chart?.expansions[pillar]?.[action];
  if (!habit) return "";
  if (!atom) return habitLabels[habit];
  const { count, target, complete } = actionProgress(chart, pillar + ":" + action, atom);
  return `${habitLabels[habit]} · ${complete ? "已達成" : "累積"} ${count}/${target} 次`;
}
/**
 * Island owner level: every building stage reached is a point (64 buildings × 4 stages).
 * Going from level n to n + 1 takes 4n + 4 points, so early levels come quickly.
 */
const ranks = [[1, "見習島主"], [3, "開拓者"], [5, "營造師"], [7, "島嶼領主"], [9, "燈火守護者"], [11, "傳說燈主"]];
function islandLevel(points) {
  let level = 1;
  let floor = 0;
  while (points >= floor + 4 * level + 4) {
    floor += 4 * level + 4;
    level++;
  }
  const rank = ranks.filter(([from]) => level >= from).at(-1)[1];
  return { level, rank, into: points - floor, need: 4 * level + 4 };
}
let shownLevel = 0;
function updateHud(done) {
  let points = 0;
  let built = 0;
  for (const pillar of data.pillars) {
    const growth = pillar.growth ?? pillar.checked.map(Number);
    for (const ratio of growth) {
      const stage = buildStage(ratio ?? 0);
      points += stage;
      if (stage >= 4) built++;
    }
  }
  const { level, rank, into, need } = islandLevel(points);
  $("#hudLevel").textContent = level;
  $("#hudRank").textContent = rank;
  $("#hudXp").style.width = Math.round((into / need) * 100) + "%";
  $("#hudXpText").textContent = `${into} / ${need}`;
  $("#hudBuilt").textContent = built;
  $("#hudFuel").textContent = done;
  $("#islandHud").setAttribute("aria-label", `島主等級 ${level}（${rank}），已完工 ${built} / 64 棟，本期燃料 ${done}`);
  if (shownLevel && level > shownLevel) levelUp(level, rank);
  shownLevel = level;
}
function levelUp(level, rank) {
  const banner = $("#levelUp");
  banner.querySelector("b").textContent = "Lv " + level;
  banner.querySelector("span").textContent = rank;
  banner.hidden = false;
  banner.classList.remove("show");
  void banner.offsetWidth;
  banner.classList.add("show");
  sound.play("levelup");
  clearTimeout(levelUp.timer);
  levelUp.timer = setTimeout(() => {
    banner.hidden = true;
  }, 3200);
}
function updateProgress() {
  const counts = data.pillars.map((pillar, i) => {
    const count = pillar.checked.filter(Boolean).length;
    const description = `${pillar.name}，已完成 ${count} / 8 項行動`;
    for (const button of [pillarButtons[i], labels[i]]) {
      button.classList.toggle("complete", count === 8);
      button.lastElementChild.textContent = count + "/8";
      button.setAttribute("aria-label", description);
      button.title = description;
    }
    return count;
  });
  const done = counts.reduce((total, count) => total + count, 0);
  updateHud(done);
  const goal = chart ? goalProgress(chart) : null;
  if (goal) {
    const rhythm = periodRhythm(chart, localDate());
    data.pillars.forEach((_, i) => {
      const percent = goal.pillars[i].percent + "%";
      for (const button of [pillarButtons[i], labels[i]]) {
        button.classList.toggle("complete", goal.pillars[i].percent === 100);
        button.lastElementChild.textContent = percent;
        const description = `${data.pillars[i].name}，累積進度 ${percent}，本期已做 ${counts[i]} / 8 項`;
        button.setAttribute("aria-label", description);
        button.title = description;
      }
    });
    $("#crystalCount").textContent = `整體進度 ${goal.percent}% · 本期 ${rhythm.done}/${rhythm.total}`;
    $("#crystalProgress").max = 100;
    $("#crystalProgress").value = goal.percent;
    $("#crystalProgress").setAttribute("aria-label", "整體累積進度");
    document.querySelectorAll("#actions .habit-hint").forEach((hint) => {
      const index = [...$("#actions").children].indexOf(hint.closest("li"));
      hint.textContent = habitHint(selected, index);
    });
  } else {
    $("#crystalCount").textContent = "全表完成 " + done + " / 64";
    $("#crystalProgress").value = done;
  }
  const [place, fuel, unit] = workshops[selected];
  const amount = counts[selected];
  $("#islandWood").textContent =
    place +
    (woods[selected] ? " · " + woods[selected] : "") +
    "｜" +
    (amount
      ? `${amount} 位工人搬運${fuel}，每人每趟 1 ${unit}`
      : "勾選行動後開始供應");
  $("#chosen").textContent = goal
    ? `本支柱累積 ${goal.pillars[selected].percent}% · 本期 ${amount} / 8`
    : "本支柱 " + amount + " / 8";
}

async function saveChart(updated) {
  if (!chart) return;
  if (trial) {
    const active = readTrial();
    if (active?.id !== chart.id || active.revision !== chart.revision)
      throw new Error("這份試用目標已更新，請返回表格。");
    chart = chartSchema.parse({ ...updated, revision: chart.revision + 1, updatedAt: new Date().toISOString() });
    storeTrial(chart);
    return;
  }
  chart = await chartRequest("/api/charts", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chart: updated, expected: chart.revision }),
    signal: AbortSignal.timeout(20_000),
  });
}

async function saveCheck(pillar, action, done) {
  if (!chart) return;
  const key = pillar + ":" + action;
  const atom = chart.expansions[pillar][action];
  const today = localDate();
  if (trial) return saveChart(setActive(chart, key, atom, today, done));
  // Members send single check-ins the server merges, so other devices are never overwritten.
  const result = await chartRequest("/api/charts/" + chart.id + "/checkins", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ops: checkinOps(chart, key, atom, today, done) }),
    signal: AbortSignal.timeout(20_000),
  });
  chart = result;
}

async function updateCheck(pillar, action, check) {
  if (saving) return;
  const done = check.checked;
  const status = $("#checkStatus");
  saving = true;
  status.textContent = data === seed ? "" : "儲存中…";
  $("#actions").setAttribute("aria-busy", "true");
  const hadFocus = document.activeElement === check;
  $("#actions").inert = true;
  try {
    const before = chart;
    await saveCheck(pillar, action, done);
    data.pillars[pillar].checked[action] = done;
    if (chart) growthOf(chart).forEach((g, i) => Object.assign(data.pillars[i], g));
    else data.pillars[pillar].growth[action] = done ? 1 : 0;
    updateProgress();
    stage?.refreshProgress({ pillar, action, done });
    const earned = before && chart ? milestonesBetween(before, chart) : [];
    status.textContent = earned.length ? "🎉 " + earned.join(" ") : data === seed ? "" : "已儲存";
  } catch (error) {
    check.checked = data.pillars[pillar].checked[action];
    status.textContent =
      error.name === "TimeoutError"
        ? "儲存逾時，請重新整理確認進度。"
        : error.message;
  } finally {
    saving = false;
    $("#actions").inert = false;
    $("#actions").removeAttribute("aria-busy");
    $("#actions")
      .querySelectorAll("input")
      .forEach((input) => {
        input.disabled = false;
      });
    if (
      hadFocus &&
      check.isConnected &&
      document.activeElement === document.body
    )
      check.focus();
  }
}

function unavailable() {
  canvas.hidden = true;
  $("#sceneUnavailable").hidden = false;
  $(".scene-footer").hidden = true;
  $(".island-tools").hidden = true;
  $("#islandLabels").hidden = true;
  $("#downloadPostcard").disabled = true;
  stage = null;
}

function showIslandName() {
  const name = islandName || defaultIslandName;
  for (const element of [$("#sceneName"), $("#immersiveIslandName")]) {
    element.textContent = name;
    element.lang = islandName ? "zh-Hant" : "ja";
  }
  document.title = name + " · 願いの曼陀羅";
}

const nameplate = $("#nameplateDialog");
const nameplateStatus = $("#nameplateStatus");
const nameInput = $("#islandName");
$("#islandNameplate").onclick = () => {
  if (saving) return;
  nameInput.value = islandName;
  nameplateStatus.textContent = "";
  nameplate.showModal();
};
$("#closeNameplate").onclick = () => nameplate.close();
$("#nameplateForm").onsubmit = async (event) => {
  event.preventDefault();
  if (saving) return;
  const name = nameInput.value.trim();
  saving = true;
  try {
    if (chart && name !== islandName) await saveChart({ ...chart, islandName: name });
    islandName = name;
    showIslandName();
    nameplate.close();
  } catch (error) {
    nameplateStatus.textContent = error.message;
  } finally {
    saving = false;
  }
};

$("#downloadPostcard").onclick = async (event) => {
  if (!stage || saving) return;
  const button = event.currentTarget;
  button.disabled = true;
  nameplateStatus.textContent = "正在製作明信片…";
  try {
    const name = nameInput.value.trim() || defaultIslandName;
    await document.fonts.ready;
    const blob = await makePostcard(canvas, {
      name,
      goal: data.goal,
      pillars: data.pillars,
      sky: getComputedStyle(canvas.parentElement).getPropertyValue("--scene-sky").trim(),
    }, (draw) => stage.capture(draw));
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name.replace(/[<>:"/\\|?*]/g, " ") + "・進度明信片.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    nameplateStatus.textContent = "明信片已下載。";
  } catch {
    nameplateStatus.textContent = "明信片製作失敗，請再試一次。";
  } finally {
    button.disabled = !stage;
  }
};

function syncRotation() {
  $("#rotate").textContent = auto ? "暫停旋轉" : "自動旋轉";
  $("#rotate").setAttribute("aria-pressed", String(auto));
  stage?.setAuto(auto);
}
$("#rotate").onclick = () => {
  auto = !auto;
  syncRotation();
};
$("#daylight").addEventListener("click", (event) => {
  const button = event.target.closest("[data-time]");
  if (!button) return;
  $("#daylight")
    .querySelectorAll("button")
    .forEach((item) =>
      item.setAttribute("aria-pressed", String(item === button)),
    );
  canvas.closest(".viewport").dataset.time = button.dataset.time;
  stage?.setTime(button.dataset.time);
  sound.setTime(button.dataset.time);
});
// Sound: synthesized ambience and check-in effects, remembered per device, started on the first tap.
const soundKey = "mandala-island-sound";
const sound = makeSound();
try {
  if (localStorage.getItem(soundKey) === "0") sound.setEnabled(false);
} catch {
  // Storage blocked: sound stays on.
}
function syncSound() {
  $("#soundToggle").setAttribute("aria-pressed", String(sound.enabled));
  $("#soundToggle").textContent = sound.enabled ? "🔊 音效" : "🔇 音效";
}
syncSound();
$("#soundToggle").onclick = () => {
  sound.setEnabled(!sound.enabled);
  sound.unlock();
  try {
    localStorage.setItem(soundKey, sound.enabled ? "1" : "0");
  } catch {
    // Not remembered, still applied.
  }
  syncSound();
};
const unlockSound = () => sound.unlock();
document.addEventListener("pointerdown", unlockSound, { once: true, capture: true });
document.addEventListener("keydown", unlockSound, { once: true, capture: true });
/** A floating "+1" over the building that was just checked in. */
function cheer(x, y, text, variant = "") {
  if (x < 0 || x > 100 || y < 0 || y > 100) return;
  const note = document.createElement("div");
  note.className = variant ? "cheer " + variant : "cheer";
  note.textContent = text;
  note.style.left = x + "%";
  note.style.top = y + "%";
  note.setAttribute("aria-hidden", "true");
  canvas.closest(".viewport").append(note);
  note.addEventListener("animationend", () => note.remove());
  setTimeout(() => note.remove(), 3000);
}
$("#islandOverview").onclick = () => stage?.focusIsland(-1);

// ── 守夜: the weekly night raid, replayed on the island ──
let captionTimer = 0;
function caption(text, linger = 0) {
  const box = $("#raidCaption");
  clearTimeout(captionTimer);
  box.textContent = text;
  box.hidden = !text;
  if (linger) captionTimer = setTimeout(() => (box.hidden = true), linger);
}
function raidToWatch() {
  if (data === seed) return { raid: sampleRaid, rehearsal: false };
  const played = latestRaid(chart);
  if (played) return { raid: played, rehearsal: false };
  // A wish younger than a week has no raid behind it yet: rehearse this week's.
  return { raid: nightRaid(chart, weekStart(localDate())), rehearsal: true };
}
function watchRaid() {
  const { raid, rehearsal } = raidToWatch();
  if (!stage || !raid) return;
  const names = (list) => list.map((i) => "「" + data.pillars[i].name + "」").join("、");
  const lead = rehearsal ? "預演 · " : "";
  const lines = [
    `${lead}夜幕降臨。火光 ${raid.defense}，暗潮 ${raid.attack}。`,
    "暗潮從海上湧來，這週越安靜的支柱，那一面越濃。",
    `中央火炬與完成的建築射出火光（本週打卡 ${raid.fire} 次，防禦塔 ${raid.towers} 座）。`,
    raid.held ? "火光守住了，暗潮退回海上。" : `暗潮從${names(raid.breached)}那一面湧上岸。`,
    raid.held
      ? `${lead}守住了 ✓ 累積的火光擋下了這一夜。`
      : `${lead}${names(raid.breached)}待修補：在那個支柱打 ${raid.challenge ? 2 : 1} 次卡，燈就會重新亮起。建築和累積都還在。`,
  ];
  $("#watchRaid").disabled = true;
  document.querySelector('#daylight [data-time="night"]')?.click();
  setGoalList(false);
  stage.playRaid(raid, (step) => {
    if (step < 5) caption(lines[step]);
    else {
      caption(lines[4], 12_000);
      $("#watchRaid").disabled = false;
      // Back to the real state: a replay never changes what is repaired.
      if (data !== seed) growthOf(chart).forEach((g, i) => Object.assign(data.pillars[i], g));
      updateProgress();
      stage.refreshProgress();
    }
  });
}
$("#watchRaid").onclick = watchRaid;
// Battery saving: remembered per device; on by default for phones and Data Saver.
const powerKey = "mandala-island-power-save";
function defaultPowerSave() {
  try {
    const saved = localStorage.getItem(powerKey);
    if (saved !== null) return saved === "1";
  } catch {
    // Storage blocked: fall back to the device guess.
  }
  return navigator.connection?.saveData === true || matchMedia("(pointer: coarse) and (max-width: 820px)").matches;
}
let powerSave = defaultPowerSave();
function syncPowerSave() {
  $("#powerSave").setAttribute("aria-pressed", String(powerSave));
  stage?.setLowPower(powerSave);
}
$("#powerSave").onclick = () => {
  powerSave = !powerSave;
  try {
    localStorage.setItem(powerKey, powerSave ? "1" : "0");
  } catch {
    // Not remembered, still applied.
  }
  syncPowerSave();
};
function setGoalList(open) {
  const list = $("#goalList");
  const button = $("#toggleGoals");
  list.hidden = !open;
  $(".workspace").classList.toggle("goals-hidden", !open);
  button.textContent = open ? "收起清單" : "顯示清單";
  button.setAttribute("aria-expanded", String(open));
}
$("#toggleGoals").onclick = () => setGoalList($("#goalList").hidden);
$("#toggleLabels").onclick = (event) => {
  showLabels = !showLabels;
  hoveredIsland = -1;
  event.currentTarget.setAttribute("aria-pressed", String(showLabels));
  updateLabels();
};

if (data) startWorld();

/** dawn 5–9, day 9–17, dusk 17–19, night otherwise, by the viewer's clock. */
function clockTime(hour = new Date().getHours()) {
  if (hour >= 5 && hour < 9) return "dawn";
  if (hour >= 9 && hour < 17) return "day";
  if (hour >= 17 && hour < 19) return "dusk";
  return "night";
}
function startWorld() {
  choose(0);
  try {
    stage = mountStage(canvas, {
      pillars: data.pillars,
      onPillar: (index) => {
        sound.play("select");
        if (index === 8) stage?.focusIsland(-1);
        else choose(index, true);
      },
      onCheer: cheer,
      onSound: (name) => sound.play(name),
      onLabels: (positions) => {
        labelPositions = positions;
        updateLabels();
      },
      onHover: (index) => {
        hoveredIsland = index;
        updateLabels();
      },
      onDelivery: (message) => {
        $("#delivery").textContent = message;
      },
      onUnavailable: unavailable,
      lowPower: powerSave,
    });
    syncPowerSave();
    document.querySelector(`#daylight [data-time="${clockTime()}"]`)?.click();
    if (route.get("raid") === "1") setTimeout(watchRaid, 1600);
  } catch (error) {
    console.warn("Mandala scene could not start", error);
  }
  if (stage) {
    $(".island-tools").hidden = false;
    $("#islandLabels").hidden = false;
  } else unavailable();
  syncRotation();
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      stage?.dispose();
      sound.dispose();
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && chart) location.reload();
  });

  const fullscreen = $("#fullscreen");
  if (document.fullscreenEnabled) {
    const exitFullscreen = $("#exitFullscreen");
    let listWasOpen;
    fullscreen.hidden = false;
    document.addEventListener("fullscreenchange", () => {
      const immersive = document.fullscreenElement === document.documentElement;
      document.body.classList.toggle("world-immersive", immersive);
      exitFullscreen.hidden = !immersive;
      fullscreen.setAttribute("aria-pressed", String(immersive));
      if (immersive) {
        listWasOpen = !$("#goalList").hidden;
        setGoalList(false);
        exitFullscreen.focus({ preventScroll: true });
      } else if (listWasOpen !== undefined) {
        setGoalList(listWasOpen);
        listWasOpen = undefined;
        fullscreen.focus({ preventScroll: true });
      }
    });
    fullscreen.onclick = async () => {
      try {
        await document.documentElement.requestFullscreen();
        $("#worldStatus").hidden = true;
      } catch {
        const status = $("#worldStatus");
        status.textContent = "無法切換全螢幕，請使用瀏覽器的全螢幕功能。";
        status.hidden = false;
      }
    };
    exitFullscreen.onclick = () => document.exitFullscreen();
  }
}

function escapeXML(s) {
  return String(s).replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
}
function svgChart() {
  const pos = [
      [0, 0],
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
      [1, 2],
      [0, 2],
      [0, 1],
    ],
    cells = Array.from({ length: 9 }, () => Array(9).fill(null));
  cells[4][4] = { text: data.goal, c: "#304636", dark: true };
  pos.forEach(([x, y], i) => {
    cells[3 + y][3 + x] = { text: data.pillars[i].name, c: colors[i] };
    cells[y * 3 + 1][x * 3 + 1] = {
      text: data.pillars[i].name,
      c: colors[i],
    };
    pos.forEach(([ax, ay], j) => {
      cells[y * 3 + ay][x * 3 + ax] = {
        text: data.pillars[i].actions[j],
        c: colors[i],
        light: true,
      };
    });
  });
  let s =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1180" viewBox="0 0 1080 1180"><rect width="1080" height="1180" fill="#f7f7ef"/><text x="45" y="55" font-family="Arial,sans-serif" font-size="25" fill="#304636">願いの曼陀羅 · 我的曼陀羅表</text><text x="45" y="88" font-family="Arial,sans-serif" font-size="13" fill="#7d8b74">一個核心目標 / 八個支柱 / 六十四個開始的可能</text>';
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++) {
      let d = cells[y][x],
        px = 45 + x * 110,
        py = 120 + y * 110;
      s += `<rect x="${px + 2}" y="${py + 2}" width="106" height="106" rx="4" fill="${d.light ? "#fff" : d.c}" stroke="${d.light ? d.c : "#f7f7ef"}" stroke-opacity=".35"/>`;
      const chars = Array.from(d.text),
        chunks = [];
      while (chars.length) chunks.push(chars.splice(0, 7).join(""));
      const lines = chunks.slice(0, 8);
      lines.forEach((line, j) => {
        s += `<text x="${px + 55}" y="${py + 55 - (lines.length - 1) * 7 + j * 14}" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" fill="${d.light ? "#435641" : "#fff"}">${escapeXML(line)}</text>`;
      });
    }
  return (
    s +
    '<text x="45" y="1150" font-family="Arial,sans-serif" font-size="12" fill="#7d8b74">願いの曼陀羅</text></svg>'
  );
}
$("#export").onclick = () => {
  $("#chart").innerHTML = svgChart();
  $("#exportDialog").showModal();
};
$("#closeDialog").onclick = () => $("#exportDialog").close();
$("#download").onclick = () => {
  const blob = new Blob([svgChart()], {
      type: "image/svg+xml;charset=utf-8",
    }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = "我的曼陀羅表.svg";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("#print").onclick = () => window.print();
