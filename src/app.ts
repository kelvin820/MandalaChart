import { boardViewBox, pillarArrows, sheetHeight, sheetWidth, svgChart } from "./export.ts";
import {
  chartSchema,
  contextSchema,
  generationPrompt,
  validateOutput,
  applyCandidate,
  fullPlanOutput,
  fullPillarOutput,
  planExpansions,
  clearBranch,
  frequencies,
  phaseOneLoad,
  isHabit,
  localDate,
  recentCheckins,
  checkedInToday,
  setCheckin,
  todayActions,
  setDone,
  weeklyReview,
  reviewNote,
  shareSummary,
  STUCK_DAYS,
  habitCalendar,
  actionProgress,
  goalProgress,
  goalSpan,
  isComplete,
  periodRhythm,
  applyCheckins,
  checkinOps,
  isActiveWish,
  lastCheckin,
  checkinDates,
  milestonesBetween,
  weeklyStreak,
  yearOfCheckins,
  weekStart,
  nightRaid,
  latestRaid,
  raidTonightPlayed,
  toRepair,
  pillarOpenReview,
  RAID_HOUR,
  weeklyReport,
  pillarNeglected,
  phaseTurn,
  advancePhase,
  extendPhase,
  actionNotes,
  NOTE_MAX,
  AMOUNT_MAX,
  lastUnit,
  photosBetween,
  replaceAtom,
  shrinkOutput,
  repairNeed,
  heldStreak,
  setChallenge,
  giftsThisWeek,
  GIFTS_PER_WEEK,
  setWishStatus,
  todayAcross,
  weeklyLoad,
  type TodayItem,
  type WishStatus,
  type CheckinOp,
  type Frequency,
  type Chart,
  type Context,
  type Operation,
  type Generation,
  type Pillar,
  type Atom,
} from "./domain.ts";
import { demoChart } from "./demo.ts";
import { drawOgCard, drawShareCard } from "./share-card.ts";
import { accountClient, accountHeaders, readTrial, storeTrial } from "./cloud-client.ts";
import {
  clearOffline,
  enqueue,
  flush,
  isNetworkError,
  pendingCount,
  readSnapshot,
  saveSnapshot,
  withPending,
} from "./checkins-client.ts";
import { disableReminders, enableReminders, reminderState, type ReminderState } from "./push-client.ts";
const $ = <T extends HTMLElement = HTMLElement>(s: string) =>
  document.querySelector<T>(s)!;
const app = $("#app"),
  dialog = $<HTMLDialogElement>("#dialog"),
  content = $("#dialogContent");
const escape = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const POS = [0, 1, 2, 3, -1, 4, 5, 6, 7],
  examples = [
    "建立每月穩定現金流的被動收入系統",
    "一年內把日文學到能獨自在日本旅行對話",
    "半年內體脂從 24% 降到 18%",
    "把內湖辦公室改造成共享辦公室並開始招租",
  ];
let charts: Chart[] = [],
  current: Chart | null = null,
  selected: number | null = null,
  actionIndex: number | null = null,
  pillarDetailOpen = false,
  ready = false,
  loadError = "",
  draft: Context & { goal: string } = { goal: "", deadline: "", currentState: "", constraints: "" },
  busy = false;
let noticeTimer: number;
type Allowance = { total: number; used: number; remaining: number };
type AppConfig = {
  mode?: "vercel";
  modelReady: boolean;
  provider: string | null;
  signedIn?: boolean;
  publishableKey?: string;
  allowance?: Allowance;
  checkoutReady?: boolean;
  sandboxPayments?: boolean;
};
let cloud: AppConfig | null = null;
let account: Awaited<ReturnType<typeof accountClient>> | null = null;
let accountUserId: string | null = null;
let loadRevision = 0;
let checkingPurchase = false;
const guest = () => !!cloud && !cloud.signedIn;
/** Set while the app runs from the offline snapshot. */
let offlineOwner: string | null = null;
/** Daily reminder switch: only for signed-in members when the server has push keys. */
let pushKey: string | null = null;
let reminder: ReminderState | null = null;
async function refreshReminder() {
  pushKey = null;
  reminder = null;
  if (!cloud?.signedIn || offlineOwner) return;
  try {
    pushKey = (await api<{ publicKey: string | null }>("/api/push")).publicKey;
    if (pushKey) reminder = await reminderState();
  } catch {
    pushKey = null;
  }
}
const ownerKey = () => offlineOwner ?? (cloud ? accountUserId : "local");

function readCheckoutDraft() {
  const value = sessionStorage.getItem("mandala-checkout-draft");
  if (!value) return;
  sessionStorage.removeItem("mandala-checkout-draft");
  try {
    const stored = JSON.parse(value);
    if (typeof stored.goal === "string")
      draft = { goal: stored.goal.slice(0, 200), ...contextSchema.parse(stored) };
  } catch {
    // The form is still usable if the temporary draft cannot be restored.
  }
}

class AppProblem extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
/** Milestones earned by the last check-in; the next toast shows them instead. */
let celebration: string[] = [];
function toast(s: string) {
  const party = celebration.length > 0;
  $("#toast").textContent = party ? "🎉 " + celebration.join(" ") : s;
  celebration = [];
  $("#toast").classList.toggle("celebrate", party);
  $("#toast").classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(
    () => $("#toast").classList.remove("show"),
    party ? 7000 : 4500,
  );
}
async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  if (guest() && path.startsWith("/api/charts"))
    return trialApi(path, init) as T;
  const user = accountUserId;
  const headers = await accountHeaders();
  if (user !== accountUserId) throw Error("帳號已切換，請重試。");
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...headers, ...init?.headers },
  });
  let body: any;
  try {
    body = await response.json();
  } catch {
    throw Error("服務回應中斷，請稍後再試。");
  }
  if (user !== accountUserId) throw Error("帳號已切換，請重試。");
  if (!response.ok) throw new AppProblem(body.error || "操作失敗，請稍後再試。", body.code);
  return body;
}

// ── Check-in photos: private files, fetched with the account headers ──
const MAX_PHOTO_BYTES = 800_000;
const photoUrls = new Map<string, Promise<string>>();
/** Shrinks a picked image to a JPEG the server accepts (longest side 1280, under 800 KB). */
async function compressPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("這張照片無法讀取，請換一張（JPEG 或 PNG）。");
  });
  let side = 1280;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", attempt < 3 ? 0.82 - attempt * 0.1 : 0.6));
    if (blob && blob.size <= MAX_PHOTO_BYTES) {
      bitmap.close();
      return blob;
    }
    if (attempt >= 2) side = Math.round(side * 0.8);
  }
  bitmap.close();
  throw Error("照片太大，請換一張。");
}
async function sendPhoto(chart: Chart, key: string, date: string, photo: Blob | null) {
  const headers = await accountHeaders();
  const response = await fetch(`/api/charts/${chart.id}/photos/${key.replace(":", "-")}/${date}`, {
    method: photo ? "PUT" : "DELETE",
    headers: { ...headers, ...(photo ? { "Content-Type": "image/jpeg" } : {}) },
    body: photo,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || "照片沒有存好，請稍後再試。");
  const saved = chartSchema.parse(body.chart);
  replaceChart(saved);
  rememberCharts();
  return saved;
}
function photoUrl(chartId: string, id: string) {
  let url = photoUrls.get(id);
  if (!url) {
    url = accountHeaders()
      .then((headers) => fetch(`/api/charts/${chartId}/photos/${id}.jpg`, { headers }))
      .then((r) => (r.ok ? r.blob() : Promise.reject(Error("photo"))))
      .then((b) => URL.createObjectURL(b));
    url.catch(() => photoUrls.delete(id));
    photoUrls.set(id, url);
  }
  return url;
}
function photoThumb(c: Chart, id: string, label: string) {
  return `<button type="button" class="photo-thumb" data-action="viewPhoto" data-chart="${c.id}" data-photo="${id}" aria-label="${escape(label)}的照片"><img alt="" data-chart="${c.id}" data-photo="${id}"></button>`;
}
/** Fills in photo thumbnails as they appear on the page. */
function watchPhotos() {
  const fill = () => {
    for (const img of document.querySelectorAll<HTMLImageElement>("img[data-photo]:not([src])")) {
      img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
      photoUrl(img.dataset.chart!, img.dataset.photo!)
        .then((u) => (img.src = u))
        .catch(() => img.closest(".photo-thumb")?.classList.add("missing"));
    }
  };
  new MutationObserver(fill).observe(document.body, { childList: true, subtree: true });
  fill();
}
watchPhotos();

function trialApi(path: string, init?: RequestInit) {
  const chart = readTrial();
  if (path === "/api/charts" && (!init?.method || init.method === "GET"))
    return { charts: chart ? [chart] : [] };
  if (path === "/api/charts" && init?.method === "PUT") {
    const { chart: input, expected } = JSON.parse(String(init.body));
    const next = chartSchema.parse(input);
    if (chart && chart.id !== next.id) throw new AppProblem("每位訪客可試用一個目標。", "TRIAL_LIMIT");
    if (expected !== (chart?.revision ?? null)) throw Error("這份試用表已更新，請重新開啟。");
    const saved = { ...next, revision: chart ? chart.revision + 1 : 0, updatedAt: new Date().toISOString() };
    storeTrial(saved);
    return { chart: saved };
  }
  if (chart && path.split("?")[0] === "/api/charts/" + chart.id) {
    if (init?.method === "DELETE") storeTrial(null);
    return { chart };
  }
  throw Error("找不到這張試用表。");
}

async function bindAccount(key: string) {
  if (account) return account;
  const clerk = await accountClient(key);
  if (account) return account;
  account = clerk;
  accountUserId = clerk.user?.id ?? null;
  clerk.addListener(({ user }) => {
    const id = user?.id ?? null;
    if (id === accountUserId) return;
    if (accountUserId) {
      clearOffline();
      // The previous account's reminders must not reach the next person on this device;
      // the server drops the dead subscription on its next send.
      void disableReminders(async () => undefined).catch(() => undefined);
    }
    accountUserId = id;
    sessionStorage.removeItem("mandala-pending");
    pending = null;
    candidate = null;
    undo = null;
    selected = null;
    actionIndex = null;
    current = null;
    charts = [];
    if (dialog.open) dialog.close();
    void load();
  }, { skipInitialEmit: true });
  return clerk;
}

addEventListener("online", () => {
  const owner = ownerKey();
  if (offlineOwner || (owner && pendingCount(owner))) void load();
});
async function load() {
  const revision = ++loadRevision;
  const connection = $("#connection");
  connection.dataset.state = "loading";
  connection.textContent = "正在連線…";
  app.innerHTML =
    '<div class="loading-page"><div class="spinner"></div>正在整理你的目標…</div>';
  try {
    let config = await api<AppConfig>("/api/config");
    if (config.mode === "vercel") {
      if (config.publishableKey) {
        try {
          await bindAccount(config.publishableKey);
          config = await api<AppConfig>("/api/config");
        } catch {
          // A failed Clerk connection still permits the anonymous trial.
          config.signedIn = false;
        }
      }
      if (revision !== loadRevision) return;
      cloud = config;
    }
    const list = await api<{ charts: Chart[] }>("/api/charts");
    if (revision !== loadRevision) return;
    ready = config.modelReady;
    charts = list.charts;
    offlineOwner = null;
    const owner = guest() ? null : ownerKey();
    if (owner) {
      const synced = await flush(owner, postCheckins);
      if (revision !== loadRevision) return;
      charts = charts.map((c) => withPending(owner, synced.find((s) => s.id === c.id) ?? c));
      saveSnapshot(owner, charts);
    }
    await refreshReminder();
    if (revision !== loadRevision) return;
    connection.dataset.state = ready ? "ready" : "pending";
    connection.textContent = ready
      ? config.provider === "nvidia" ? "NVIDIA AI 已設定" : "AI 已設定"
      : "AI 尚待連線";
    loadError = "";
  } catch (e) {
    if (revision !== loadRevision) return;
    const snapshot = isNetworkError(e) ? readSnapshot() : null;
    if (snapshot) {
      offlineOwner = snapshot.owner;
      charts = snapshot.charts.map((c) => withPending(snapshot.owner, c));
      loadError = "";
      showOffline();
    } else {
      charts = [];
      loadError = (e as Error).message;
      connection.dataset.state = "error";
      connection.textContent = "連線待確認";
    }
  }
  const id = location.hash.slice(1);
  current = charts.find((c) => c.id === id) ?? null;
  const launchedAsApp = new URLSearchParams(location.search).has("app");
  const activeWishes = charts.filter(isActiveWish);
  if (!current && launchedAsApp && activeWishes.length === 1) {
    current = activeWishes[0];
    history.replaceState(null, "", "/#" + current.id);
  }
  render();
  if (launchedAsApp)
    document
      .querySelector<HTMLElement>(current ? ".today-panel" : ".across-panel")
      ?.scrollIntoView({ block: "start" });
  restorePending();
  const purchase = new URL(location.href).searchParams.get("purchase");
  if (purchase && cloud?.signedIn) void showPurchase(purchase);
}
function render() {
  const button = $("#memberButton");
  button.hidden = !cloud?.publishableKey;
  button.textContent = cloud?.signedIn ? "帳號" : "註冊／登入";
  if (current) renderChart();
  else renderHome();
}

function accountNotice() {
  if (!cloud) return "";
  if (guest()) {
    if (!cloud.publishableKey) return `<div class="membership-card">
      <p><strong>公開試用</strong>。可生成一張完整曼陀羅表，保存在這台裝置的瀏覽器。會員登入尚未開放。</p>
    </div>`;
    return `<div class="membership-card">
      <p>訪客可試用一份完整目標，先保存在這台裝置的瀏覽器。註冊後可同步到雲端，換裝置也能接著做。</p>
      <button type="button" data-action="signUp">免費註冊 · 保存目標</button>
    </div>`;
  }
  const a = cloud.allowance;
  return `<div class="membership-card">
    <p>${a ? `已建立 ${a.used} 個目標 · 可用 ${a.remaining} 個名額` : "已登入"}</p>
    ${readTrial() ? '<button type="button" data-action="claimTrial">保存這份試用目標</button>' : ""}
    ${a && a.used >= a.total && cloud.checkoutReady ? '<button type="button" data-action="checkout">購買 1 個目標名額 ↗</button>' : ""}
  </div>`;
}

function showLimit(code: string, message?: string) {
  if (code === "TRIAL_LIMIT") {
    if (cloud && !cloud.publishableKey) {
      show(modal("公開試用", `<p>${escape(message || "每位訪客可試用一個目標。這張表保存在這台裝置的瀏覽器，可以繼續編輯。")}</p>`));
      return;
    }
    show(modal("註冊後繼續你的願望", "<p>訪客可試用一個目標。註冊後可建立三個目標，並在其他裝置接著做。</p>",
      '<button type="button" class="primary" data-action="signUp">免費註冊 ↗</button>'));
  } else {
    const allowance = cloud?.allowance;
    if (allowance && allowance.used < allowance.total && !allowance.remaining) {
      show(modal("名額正在使用中", "<p>有目標正在生成，請等候完成後再試。</p>"));
      return;
    }
    show(modal("新增一個目標名額", `<p>免費名額已用完。你可以單次購買一個名額，原有目標仍可繼續編輯。</p>${cloud?.sandboxPayments ? '<p class="note">測試付款模式，無實際扣款。</p>' : ""}`, cloud?.checkoutReady
      ? '<button type="button" class="primary" data-action="checkout">前往付款 ↗</button>'
      : '<p class="note">付款功能尚未啟用。</p>'));
  }
}

async function refreshAllowance() {
  if (cloud?.signedIn) {
    const config = await api<AppConfig>("/api/config").catch(() => null);
    if (config?.allowance) cloud.allowance = config.allowance;
  }
}

async function showPurchase(id: string) {
  if (!cloud?.signedIn || checkingPurchase) return;
  checkingPurchase = true;
  const stateBox = `<p id="purchaseState" role="status">正在確認付款結果…</p>`;
  show(modal("付款進度", stateBox, '<button type="button" data-action="checkPurchase">重新確認</button>'));
  const statusBox = $("#purchaseState");
  try {
    for (let i = 0; i < 8 && statusBox.isConnected && dialog.open; i++) {
      const status = await api<Allowance & { state: string }>("/api/billing/status?id=" + encodeURIComponent(id));
      if (status.state === "paid") {
        cloud.allowance = status;
        const url = new URL(location.href);
        url.searchParams.delete("purchase");
        history.replaceState(null, "", url);
        dialog.close();
        render();
        toast("付款已確認，新增 1 個目標名額。");
        return;
      }
      if (status.state !== "open") {
        statusBox.textContent = status.state === "refunded" ? "這筆付款已退款。" : "這筆付款已過期。";
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1800));
    }
    statusBox.textContent = "仍在等候付款確認。可以稍後再查詢，請勿重複付款。";
  } catch (error) {
    statusBox.textContent = (error as Error).message;
  } finally {
    checkingPurchase = false;
  }
}
function contextFields(prefix: string, c: Context, local = false) {
  const hours = local
    ? ""
    : `<label class="field"><span class="label">每週可投入時間（小時）</span><input id="${prefix}Hours" type="number" inputmode="decimal" min="0" max="168" step="0.5" value="${c.weeklyHours ?? ""}" placeholder="例如：5"></label>`;
  const target = local
    ? ""
    : `<label class="field"><span class="label">目標日期</span><input id="${prefix}TargetDate" type="date" value="${c.targetDate ?? ""}" aria-describedby="${prefix}TargetHint"><small id="${prefix}TargetHint" class="field-hint">用來計算每個習慣要累積幾次。沒填時從期限文字推算，推不出來以 90 天計。</small></label>`;
  return `<div class="context-fields">${hours}${target}<label class="field"><span class="label">期限${local ? "（這個支柱）" : ""}</span><input id="${prefix}Deadline" maxlength="100" value="${escape(c.deadline)}" placeholder="${local ? "留空沿用整體期限" : "例如：半年內、2027 年 6 月前"}"></label><label class="field"><span class="label">目前起點</span><textarea id="${prefix}State" maxlength="500" rows="2" placeholder="${local ? "這個能力目前做到哪裡？" : "例如：完全新手、已有基礎但停滯半年"}">${escape(c.currentState)}</textarea></label><label class="field"><span class="label">限制條件</span><textarea id="${prefix}Constraints" maxlength="500" rows="2" placeholder="${local ? "局部條件應符合整體時間與預算" : "例如：每週能投入三小時、預算有限"}">${escape(c.constraints)}</textarea></label></div>`;
}
function readContext(prefix: string): Context {
  const hours = document.querySelector<HTMLInputElement>(`#${prefix}Hours`)?.value.trim();
  const weeklyHours = hours ? Math.min(168, Math.max(0, Number(hours))) : NaN;
  const targetDate = document.querySelector<HTMLInputElement>(`#${prefix}TargetDate`)?.value || undefined;
  return contextSchema.parse({
    deadline: $<HTMLInputElement>(`#${prefix}Deadline`).value,
    currentState: $<HTMLTextAreaElement>(`#${prefix}State`).value,
    constraints: $<HTMLTextAreaElement>(`#${prefix}Constraints`).value,
    ...(Number.isFinite(weeklyHours) ? { weeklyHours } : {}),
    ...(targetDate ? { targetDate } : {}),
  });
}
function renderHome() {
  const disabled = loadError ? "disabled" : "";
  const steps = [
    ["先說清楚想要什麼", "寫下目標，視需要補充期限、起點與限制。"],
    ["找出八個支柱", "從不同方向找出支持目標的能力、習慣與資源。"],
    ["拆成可以開始的行動", "每個支柱各有八項行動，可以逐一檢核。"],
  ];
  app.innerHTML = `
    ${acrossPanel()}
    ${archipelago()}
    <section class="hero">
      <div class="hero-copy">
        <h1>從一個願望，<br><em>走出下一步。</em></h1>
        <p>把願望拆成八個方向，找出今天就能做的事。每完成一項行動，便為中央火炬添一分微光。</p>
        <div class="hero-actions">
          <button type="button" class="hero-primary" data-action="focusGoal">開始寫下目標 <span aria-hidden="true">↓</span></button>
          <button type="button" class="hero-demo" data-action="demo" ${disabled}>看看範例 <span aria-hidden="true">↗</span></button>
        </div>
      </div>
      <mandala-preview class="hero-art" aria-hidden="true"></mandala-preview>
    </section>
    ${loadError ? `<div class="error-banner" role="alert">${escape(loadError)} <button data-action="reload">重新連線</button></div>` : ""}
    <div class="home-layout">
      <section class="panel goal-panel" aria-labelledby="goalFormTitle">
        <h2 id="goalFormTitle" class="panel-heading">你的終極目標</h2>
        <form id="createForm">
          <label class="field">
            <span class="label">你想實現什麼？</span>
            <textarea id="goalInput" class="goal-input" maxlength="200" required placeholder="例如：一年後，能自信地用英文完成工作簡報">${escape(draft.goal)}</textarea>
          </label>
          <div class="examples" aria-label="目標範例" role="group">
            ${examples.map((goal, i) => `<button type="button" data-action="example" data-index="${i}">${escape(goal)}</button>`).join("")}
          </div>
          <details class="context" open>
            <summary>讓拆解更貼近你：每週時間、期限、起點與限制（建議填寫）</summary>
            ${contextFields("home", draft)}
          </details>
          <div class="submit-row">
            <small>${ready ? "八個支柱 · 六十四項行動" : "可匯入外部 AI 的結果"}</small>
            <button class="primary" type="submit" ${disabled}>${ready ? "一鍵生成完整曼陀羅表 ↗" : "開始拆解目標 ↗"}</button>
          </div>
        </form>
        ${accountNotice()}
      </section>
      <aside class="home-side" aria-labelledby="stepsTitle">
        <h2 id="stepsTitle">目標拆解流程</h2>
        <ol class="steps" role="list">
          ${steps.map(([title, text], i) => `
            <li class="step-item">
              <span aria-hidden="true">0${i + 1}</span>
              <div><strong>${title}</strong><p>${text}</p></div>
            </li>`).join("")}
        </ol>
      </aside>
    </div>
    <section class="list-section" id="my-charts" aria-labelledby="chartsTitle">
      <div class="list-head">
        <h2 id="chartsTitle" tabindex="-1">我的曼陀羅表 <span class="step">${charts.length} 張</span></h2>
        <div class="inline-buttons">
          <button class="quiet" data-action="demo" ${disabled}>試用範例</button>
          ${guest() ? "" : '<button class="quiet" data-action="import">匯入備份</button><a class="quiet button-link" href="/api/backup.json" target="_blank" rel="noopener">備份全部 ↓</a>'}
        </div>
      </div>
      ${savedGroups()}
    </section>`;
  $("#createForm").onsubmit = (e) => {
    e.preventDefault();
    draft = {
      goal: $<HTMLTextAreaElement>("#goalInput").value.trim(),
      ...readContext("home"),
    };
    if (!draft.goal) return;
    if (guest() && readTrial()) return showLimit("TRIAL_LIMIT");
    if (cloud?.signedIn && cloud.allowance?.remaining === 0) return showLimit("GOAL_LIMIT");
    openPrompt("create");
  };
  $("#goalInput").oninput = () =>
    (draft.goal = $<HTMLTextAreaElement>("#goalInput").value);
}

function progress(c: Chart) {
  const goal = goalProgress(c);
  const branches = goal.pillars.map((p, index) => ({
    total: p.total,
    done: p.complete,
    percent: p.percent,
    stale: c.stale.includes(index),
  }));
  return {
    branches,
    expanded: branches.filter((branch) => branch.total).length,
    done: goal.complete,
    percent: goal.percent,
    checkins: goal.checkins,
  };
}

const chartDate = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
});

const frequencyLabel: Record<Frequency, string> = {
  once: "一次性",
  daily: "每天",
  weekly: "每週",
  monthly: "每月",
};
const phaseLabel = ["", "第一階段", "中期", "後期"];
/** Key-order-independent equality, so re-saving an unchanged atom keeps its check mark. */
function sameAtom(a: Atom, b: Atom) {
  const keys: (keyof Atom)[] = ["title", "detail", "kind", "criterion", "minutes", "frequency", "phase"];
  return keys.every((k) => a[k] === b[k]);
}
function atomMeta(a: Atom) {
  const parts = [
    a.frequency && frequencyLabel[a.frequency],
    a.minutes && `${a.minutes} 分鐘`,
    a.phase && phaseLabel[a.phase],
  ].filter(Boolean);
  return parts.length ? `<span class="atom-meta">${parts.join(" · ")}</span>` : "";
}
const startHereTag = '<span class="start-here">★ 從這裡開始</span>';
function formatHours(minutes: number) {
  const hours = minutes / 60;
  return hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : String(Math.round(hours));
}
/** Status line under an action cell: habits show recent check-ins, one-time tasks show done. */
function cellStatus(c: Chart, key: string, a: Atom) {
  if (isHabit(a)) {
    const { count, target, complete } = actionProgress(c, key, a);
    const today = checkedInToday(c, key, localDate()) ? "今天 ✓ · " : "";
    if (complete) return `${today}✓ 已達成 ${count}/${target} 次`;
    return count ? `${today}累積 ${count}/${target} 次` : "檢視做法並打卡 ↗";
  }
  return c.doneActions[key] ? "✓ 已完成" : "檢視做法與完成標準 ↗";
}
function todayItem(c: Chart, { pillar, key, atom }: TodayItem) {
  const p = actionProgress(c, key, atom);
  return `<li class="today-item">
        <div>
          <small>支柱 0${pillar + 1} · ${escape(c.subGoals[pillar].title)}</small>
          <strong>${atom.startHere ? "★ " : ""}${escape(atom.title)}</strong>
          ${atomMeta(atom)}${isHabit(atom) ? `<span class="today-count">累積 ${p.count}/${p.target} 次</span>` : ""}
        </div>
        <button type="button" class="amber" data-action="checkin" data-chart="${c.id}" data-key="${key}">${isHabit(atom) ? "✓ 今天打卡" : "✓ 完成"}</button>
      </li>`;
}
/** Home page: today's actions from every active wish, grouped by wish, at most six. */
function acrossPanel() {
  const active = charts.filter(isActiveWish);
  if (!active.length || loadError) return "";
  const today = localDate();
  const groups = todayAcross(charts, today);
  const load = weeklyLoad(charts, today);
  const body = groups.length
    ? groups
        .map(
          ({ chart, items }) => `<div class="across-group">
        <button type="button" class="across-wish" data-action="open" data-id="${chart.id}">${escape(chart.goal)} <span aria-hidden="true">↗</span></button>
        <ol class="today-list" role="list">${items.map((item) => todayItem(chart, item)).join("")}</ol>
      </div>`,
        )
        .join("")
    : '<p class="note">所有進行中的願望，今天該做的都完成了。明天再回來。</p>';
  const warning = load.over
    ? `<p class="note load-warning">進行中的 ${load.wishes} 個願望，本階段每週合計約 ${formatHours(load.minutes)} 小時，超過你設定的 ${load.available} 小時。可以先暫停一個願望，讓其他願望走得更穩。</p>`
    : "";
  return `<section class="today-panel across-panel" aria-labelledby="acrossTitle">
    <div class="today-heading"><h2 id="acrossTitle" tabindex="-1">今天先做這幾件</h2><span>${today} · ${active.length} 個進行中的願望 · ${streakText(active.flatMap(checkinDates))}</span></div>
    ${noteNudge()}
    ${body}
    ${warning}
    ${reminderRow()}
  </section>`;
}
function statusPanel(c: Chart) {
  const p = progress(c);
  const since = c.statusAt ? `（${c.statusAt.slice(0, 10)} 起）` : "";
  const text = {
    active: "",
    paused: `這個願望暫停中${since}。不會出現在「今天」與提醒裡，累積打卡 ${p.checkins} 次都保留著，準備好了就恢復。`,
    done: `🏆 已實現${since}！累積打卡 ${p.checkins} 次，整體進度 ${p.percent}%。這張表會留在成就館。`,
    archived: `已封存${since}。不會出現在「今天」、提醒與每週回顧裡，紀錄都保留著。`,
  }[c.status];
  return `<section class="today-panel status-panel" data-status="${c.status}"><p>${text}</p>${
    c.status === "archived" ? "" : '<button type="button" data-action="setStatus" data-status="active">恢復進行</button>'
  }</section>`;
}
function statusButtons(c: Chart) {
  const b = (to: WishStatus, label: string) => `<button data-action="setStatus" data-status="${to}">${label}</button>`;
  if (c.status === "active") return b("paused", "暫停") + b("done", "標記為已實現");
  if (c.status === "archived") return b("active", "取消封存");
  return b("archived", "封存");
}
/** One wish as a small island: eight buildings that rise with each pillar, a fire lit by this week's check-ins. */
function islandSvg(c: Chart) {
  const today = localDate();
  const p = progress(c);
  const lit = checkinDates(c).some((d) => d >= weekStart(today) && d <= today);
  const towers = c.subGoals
    .map((_, i) => {
      const a = ((i + 0.5) * Math.PI * 2) / 8;
      const x = 60 + Math.cos(a) * 30,
        y = 40 + Math.sin(a) * 15;
      const pct = p.branches[i]?.total ? p.branches[i].percent : 0;
      const h = 3 + (pct / 100) * 13;
      const dim = c.expansions[i] && pillarNeglected(c, i, today);
      return `<rect x="${(x - 3).toFixed(1)}" y="${(y - h).toFixed(1)}" width="6" height="${h.toFixed(1)}" rx="1" class="${pct >= 100 ? "done" : dim ? "dim" : ""}"/>`;
    })
    .join("");
  const flame = 3 + (p.percent / 100) * 6;
  return `<svg viewBox="0 0 120 72" aria-hidden="true" class="mini-island" data-lit="${lit}">
    <ellipse cx="60" cy="44" rx="56" ry="24" class="sea"/>
    <polygon points="34,30 48,22 72,22 86,30 86,48 72,57 48,57 34,48" class="land"/>
    ${towers}
    <circle cx="60" cy="38" r="${(flame + 5).toFixed(1)}" class="halo"/>
    <circle cx="60" cy="38" r="${flame.toFixed(1)}" class="fire"/>
  </svg>`;
}
/** Every wish at a glance as an archipelago; shown once there is more than one. */
function archipelago() {
  const shown = charts.filter((c) => c.status !== "archived").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (shown.length < 2 || loadError) return "";
  return `<section class="archipelago" aria-labelledby="archTitle">
    <div class="today-heading"><h2 id="archTitle">我的群島</h2><span>${shown.length} 座島 · 火光代表這週有打卡</span></div>
    <div class="arch-grid">${shown
      .slice(0, 12)
      .map((c) => {
        const p = progress(c);
        const label = { active: "", paused: "暫停中", done: "成就館", archived: "" }[c.status ?? "active"];
        return `<button type="button" class="arch-island" data-action="open" data-id="${c.id}" data-status="${c.status ?? "active"}">
          ${islandSvg(c)}
          <strong>${escape(c.islandName || c.goal)}</strong>
          <small>${p.percent}% · 累積 ${p.checkins} 次${label ? ` · ${label}` : ""}</small>
        </button>`;
      })
      .join("")}</div>
  </section>`;
}
function savedGroups() {
  if (!charts.length) return '<div class="empty">還沒有建立目標。先寫下一個願望，或試用一張已填範例。</div>';
  const sorted = [...charts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const by = (s: WishStatus) => sorted.filter((c) => c.status === s);
  const list = (items: Chart[]) => `<div class="saved-list">${items.map(renderSavedCard).join("")}</div>`;
  const group = (title: string, items: Chart[], note = "") =>
    items.length ? `<h3 class="saved-group-title">${title} <span class="step">${items.length}</span></h3>${note}${list(items)}` : "";
  const archived = by("archived");
  return (
    group("進行中", by("active")) +
    group("暫停中", by("paused"), '<p class="note">暫停的願望不會出現在「今天」，也不會收到提醒；累積都保留著。</p>') +
    group("成就館", by("done")) +
    (archived.length ? `<details class="saved-archive"><summary>封存 ${archived.length} 張</summary>${list(archived)}</details>` : "")
  );
}
/** When the working phase has run its time: move on to the next phase or take two more weeks. */
function phasePanel(c: Chart) {
  const t = phaseTurn(c, localDate());
  if (!t) return "";
  return `<section class="phase-turn" aria-labelledby="phaseTitle">
    <div>
      <h2 id="phaseTitle">${phaseLabel[t.phase]}的時間到了</h2>
      <p>原本預計到 ${t.end}，這個階段完成 ${t.done}/${t.total} 項。累積都會保留，選一個方式繼續：</p>
    </div>
    <div class="phase-actions">
      <button type="button" class="amber" data-action="advancePhase">進入${phaseLabel[t.next]}，解鎖下一批行動 →</button>
      <button type="button" data-action="extendPhase">再給這個階段兩週</button>
    </div>
  </section>`;
}
/** The last check-in made from Today, offering a one-line note until one is written. */
let justChecked: { chart: string; key: string; title: string } | null = null;
function noteNudge(chartId?: string) {
  if (!justChecked || (chartId && justChecked.chart !== chartId)) return "";
  return `<div class="note-nudge"><span>剛剛打卡：${escape(justChecked.title)}</span><button type="button" data-action="noteFor" data-chart="${justChecked.chart}" data-key="${justChecked.key}">✎ 記下數量或心得</button></div>`;
}
function todayPanel(c: Chart) {
  const today = localDate();
  const items = todayActions(c, today);
  if (!Object.keys(c.expansions).length) return "";
  const body = items.length
    ? `<ol class="today-list" role="list">${items.map((item) => todayItem(c, item)).join("")}</ol>`
    : '<p class="note">今天該做的都完成了。明天再回來看看下一步。</p>';
  return `<section class="today-panel" aria-labelledby="todayTitle">
    <div class="today-heading"><h2 id="todayTitle" tabindex="-1">今天先做這幾件</h2><span>${today}</span></div>
    ${noteNudge(c.id)}
    ${body}
    ${reminderRow()}
  </section>`;
}
function reminderRow() {
  if (!pushKey || !reminder || reminder === "unsupported") return "";
  const text = {
    on: '<span>🔔 每晚提醒已開啟（台灣時間約 20:00，今天打過卡就不打擾）</span><button type="button" data-action="reminderOff">關閉</button>',
    off: '<span>想要每晚收到「今天的 3 件事」嗎？</span><button type="button" data-action="reminderOn">🔔 開啟每晚提醒</button>',
    blocked: "<span>通知已被瀏覽器封鎖。要收到提醒，請在瀏覽器的網站設定中允許通知。</span>",
    install: "<span>在 iPhone / iPad 上，先用分享選單「加入主畫面」，再從主畫面開啟，就能開啟每晚提醒。</span>",
  }[reminder];
  return `<div class="reminder-row">${text}</div>`;
}
/**
 * The weekly night watch: this week's firelight against the coming tide, the
 * latest battle report, and breached pillars waiting for repair.
 */
function watchPanel(c: Chart) {
  const now = new Date();
  const today = localDate(now);
  const week = nightRaid(c, weekStart(today));
  if (!week) return "";
  const played = raidTonightPlayed(now);
  const last = latestRaid(c, now);
  const pending = played ? week.breached : toRepair(c, today);
  const need = played ? (week.challenge ? 2 : 1) : repairNeed(c, today);
  const streak = heldStreak(c, now);
  const gifts = giftsThisWeek(c, today);
  const givers = [...new Set(gifts.map((g) => g.from).filter(Boolean))] as string[];
  const fire = gifts.length
    ? `<p class="watch-gifts">🔥 夥伴這週送來 ${gifts.length} 份火光${givers.length ? `（${givers.slice(0, 3).map(escape).join("、")}）` : ""}，其中 ${Math.min(GIFTS_PER_WEEK, gifts.length)} 份算進防守。</p>`
    : c.share
      ? '<p class="watch-gifts">把公開連結傳給夥伴，他們可以在連結頁送火光給你，每週最多 3 份算進防守。</p>'
      : "";
  const mode = `<div class="watch-mode">
      <span>${streak ? `連續守住 ${streak} 週 · ` : ""}${c.challengeSince ? "挑戰模式：暗潮跟上你的平常節奏、會從所有安靜的支柱進攻，修補要打 2 次卡" : "溫和模式：暗潮只有平常的八成，輸了也只留下待修補"}</span>
      <button type="button" data-action="toggleChallenge">${c.challengeSince ? "回到溫和模式" : "開啟挑戰模式"}</button>
    </div>`;
  const p = progress(c);
  const canWatch = p.expanded === 8 && !c.stale.length;
  const fill = Math.min(100, Math.round((week.defense / week.attack) * 100));
  const preview = played
    ? ""
    : `<div class="watch-fire" title="每次打卡添一分火光；每完成 4 項行動多一座防禦塔">
      <div><small>${now.getDay() === 0 ? "今晚" : "週日"} ${RAID_HOUR}:00 夜襲</small><strong>火光 ${week.defense} / ${week.attack}</strong><span>${week.needed ? `還差 ${week.needed} 次打卡補滿火光` : "火光已足，這週守得住"}</span></div>
      <div class="watch-track" role="progressbar" aria-label="本週火光" aria-valuemin="0" aria-valuemax="${week.attack}" aria-valuenow="${Math.min(week.defense, week.attack)}"><i style="width:${fill}%"></i></div>
    </div>`;
  const names = (list: number[]) => list.map((i) => `「${escape(c.subGoals[i].title)}」`).join("、");
  const report = last
    ? `<div class="watch-report" data-held="${last.held}">
      <p><b>${played ? "今晚" : "上週"}的夜襲：${last.held ? "守住了" : "被突破"}</b>${
        last.held
          ? `火光 ${last.defense} 擋下了 ${last.attack} 的暗潮。`
          : `暗潮從${names(last.breached)}那一面湧上岸。已完成的建築和累積都還在，只是燈熄了。`
      }</p>
      ${canWatch ? '<button type="button" data-action="watchRaid">觀看夜襲 ↗</button>' : ""}
    </div>`
    : "";
  const repairs = pending.length
    ? `<ul class="review-list" role="list">${pending
        .map((i) => {
          const r = pillarOpenReview(c, i, today);
          return `<li class="review-item">
        <div>
          <small>支柱 0${i + 1} · 待修補 · 在這個支柱打 ${need} 次卡就修好</small>
          <strong>${escape(r.title)}</strong>
          ${r.open.length ? `<span>還沒做：</span>${shrinkChips(c, r.keys)}` : ""}
        </div>
        <button type="button" data-action="reviewPillar" data-index="${i}">重拆整個支柱 ↗</button>
      </li>`;
        })
        .join("")}</ul>`
    : "";
  return `<section class="review-panel watch-panel" aria-labelledby="watchTitle">
    <div class="today-heading"><h2 id="watchTitle">守夜</h2><span>白天打卡添火光，週日夜裡守島</span></div>
    ${preview}${report}${repairs}${fire}${mode}
  </section>`;
}
const shortDate = (d: string) => d.slice(5).replace("-", "/");
/** The weekly report: what the week added, where the accumulation stands, what comes next. */
/** One button per stuck action: AI suggests smaller versions of just that action. */
function shrinkChips(c: Chart, keys: string[]) {
  return `<p class="shrink-chips">${keys
    .map((key) => {
      const [p, a] = key.split(":").map(Number);
      const atom = c.expansions[p]?.[a];
      return atom
        ? `<button type="button" data-action="shrinkAction" data-key="${key}" aria-label="用 AI 把「${escape(atom.title)}」換小"><span>${escape(atom.title)}</span><b>✨ 換小</b></button>`
        : "";
    })
    .join("")}</p>`;
}
let shrinking: { chart: string; key: string; requestId: string; options: Atom[] } | null = null;
function shrinkCards(options: Atom[]) {
  return `<div class="shrink-options">${options
    .map(
      (o, i) => `<article class="shrink-option">
        <h3>${escape(o.title)}</h3>
        <p>${escape(o.detail)}</p>
        <small>${o.minutes ? `約 ${o.minutes} 分鐘` : ""}${o.minutes && o.frequency ? " · " : ""}${o.frequency ? frequencyLabel[o.frequency] : ""}</small>
        <div class="criterion"><b>完成標準</b>${escape(o.criterion)}</div>
        <button type="button" class="primary" data-action="pickShrink" data-index="${i}">換成這個</button>
      </article>`,
    )
    .join("")}</div>`;
}
async function askShrink(c: Chart, key: string) {
  const [p, a] = key.split(":").map(Number);
  const atom = c.expansions[p]?.[a];
  if (!atom) return;
  const requestId = crypto.randomUUID();
  shrinking = { chart: c.id, key, requestId, options: [] };
  show(
    modal(
      "把這項行動換小",
      `<p class="note">${escape(atom.title)}</p><p role="status" id="shrinkStatus">AI 正在想三個更容易開始的版本…</p>`,
      '<button data-action="close">取消</button>',
    ),
  );
  const status = (s: string) => {
    const el = document.querySelector("#shrinkStatus");
    if (el && shrinking?.requestId === requestId) el.textContent = s;
  };
  try {
    let job = await api("/api/generations", {
      method: "POST",
      body: JSON.stringify({
        requestId,
        ...(cloud ? { chartId: c.id } : {}),
        operation: "shrink",
        goal: c.goal,
        deadline: c.deadline,
        currentState: c.currentState,
        constraints: c.constraints,
        ...(c.weeklyHours !== undefined ? { weeklyHours: c.weeklyHours } : {}),
        ...(c.targetDate ? { targetDate: c.targetDate } : {}),
        note: "",
        subGoals: c.subGoals,
        index: p,
        atom: a,
        actions: c.expansions[p],
      }),
    });
    for (let i = 0; job.state === "pending" && i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      if (shrinking?.requestId !== requestId) return;
      job = await api("/api/generations/" + requestId);
    }
    if (shrinking?.requestId !== requestId) return;
    if (job.state !== "succeeded") return status(job.error || "AI 這次沒有想出來，原本的行動沒有變。請稍後再試。");
    const options = shrinkOutput.parse(job.payload).options;
    shrinking.options = options;
    if (!dialog.open) return;
    show(
      modal(
        "選一個更小的版本",
        `<p class="note">原本：${escape(atom.title)}${atom.minutes ? `（約 ${atom.minutes} 分鐘）` : ""}。換掉後，舊行動的打卡次數仍算在累積裡。</p>${shrinkCards(options)}`,
        '<button data-action="close">保留原本的</button>',
      ),
    );
  } catch (error) {
    status((error as Error).message || "AI 這次沒有想出來，原本的行動沒有變。");
  }
}

function reportBlock(c: Chart) {
  const r = weeklyReport(c, localDate());
  if (!r) return "";
  const diff = r.checkins - r.lastWeek;
  const max = Math.max(1, ...r.pillars.map((p) => p.count));
  return `<div class="weekly-report">
    <h3>${r.ongoing ? "本週" : "上週"}週報 · ${shortDate(r.week)}–${shortDate(r.end)}</h3>
    <div class="report-stats">
      <span><b>${r.checkins}</b> 次打卡</span>
      <span><b>${r.days}</b>/7 天有動</span>
      <span>比前一週 ${diff >= 0 ? "+" : ""}${diff}</span>
      <span>累積 <b>${r.total}</b> 次 · 整體 ${r.percent}%${r.gained > 0 ? `（+${r.gained}）` : ""}</span>
    </div>
    <ul class="report-pillars" role="list">${r.pillars
      .map((p) => `<li><span>${escape(p.title)}</span><i><em style="width:${(p.count / max) * 100}%"></em></i><b>${p.count}</b></li>`)
      .join("")}</ul>
    ${
      r.notes.length
        ? `<div class="report-notes"><h4>這週寫下的心得</h4>${r.notes
            .slice(-3)
            .map((n) => `<p><small>${shortDate(n.date)} · ${escape(n.title)}</small>${escape(n.text)}</p>`)
            .join("")}</div>`
        : ""
    }
    ${(() => {
      const photos = photosBetween(c, r.week, r.end).slice(0, 6);
      return photos.length ? `<div class="report-photos"><h4>這週的照片</h4><div>${photos.map((p) => photoThumb(c, p.id, p.date)).join("")}</div></div>` : "";
    })()}
    ${r.amounts.length ? `<p class="report-next"><b>這週的數量：</b>${r.amounts.map((a) => `${escape(a.title)} ${a.total} ${escape(a.unit)}`).join("、")}</p>` : ""}
    ${r.next.length ? `<p class="report-next"><b>接下來先做：</b>${r.next.map(escape).join("、")}</p>` : ""}
  </div>`;
}
function reviewPanel(c: Chart) {
  const r = weeklyReview(c, localDate());
  if (!r.expandedPillars) return "";
  const stuck = r.stuck.length
    ? `<ul class="review-list" role="list">${r.stuck
        .slice(0, 3)
        .map(
          (p) => `<li class="review-item">
        <div>
          <small>支柱 0${p.pillar + 1} · ${STUCK_DAYS} 天沒有打卡</small>
          <strong>${escape(p.title)}</strong>
          <span>卡在：</span>${shrinkChips(c, p.keys)}
        </div>
        <button type="button" data-action="reviewPillar" data-index="${p.pillar}">重拆整個支柱 ↗</button>
      </li>`,
        )
        .join("")}</ul>${r.stuck.length > 3 ? `<p class="note">另有 ${r.stuck.length - 3} 個支柱也很久沒進度，先從上面這幾個開始。</p>` : ""}`
    : "";
  return `<section class="review-panel" aria-labelledby="reviewTitle">
    <div class="today-heading"><h2 id="reviewTitle">每週回顧</h2><span>近 7 天打卡 ${r.checkins} 次 · 有進度的支柱 ${r.activePillars}/${r.expandedPillars}</span></div>
    ${reportBlock(c)}
    ${stuck || '<p class="note">沒有卡住的支柱。保持這個節奏就好。</p>'}
  </section>`;
}
function loadSummary(c: Chart) {
  const load = phaseOneLoad(c);
  if (!load) return "";
  const budget = c.weeklyHours;
  const over = budget !== undefined && load.minutes > budget * 60 * 1.1;
  return `<div class="load-summary" data-over="${over}">
    <h3>第一階段每週負荷</h3>
    <p><b>約 ${formatHours(load.minutes)} 小時</b>${budget !== undefined ? ` / 你可投入 ${budget} 小時` : ""}</p>
    ${over
      ? '<p class="note">超過你可投入的時間。可以編輯行動、調高每週時數，或重新生成讓 AI 重新分配。</p>'
      : budget === undefined
        ? '<p class="note">在「編輯目標」填寫每週可投入時間，就能檢查負荷是否合理。</p>'
        : ""}
  </div>`;
}
function savedMetric(label: string, value: number, max: number, kind: string, unit = "") {
  return `<span class="saved-metric" data-kind="${kind}">
    <span class="saved-metric-label">${label} <b>${unit ? value + unit : `${value} / ${max}`}</b></span>
    <span class="progress-track" aria-hidden="true"><i style="width:${value / max * 100}%"></i></span>
  </span>`;
}

function renderSavedCard(c: Chart) {
  const { done, expanded, percent } = progress(c);
  const isRecent = Date.now() - Date.parse(c.createdAt) < 86_400_000;
  let status = "ready";
  let label = "待開始";
  if (c.stale.length) {
    status = "review";
    label = "待確認";
  } else if (done === 64) {
    status = "complete";
    label = "已完成";
  } else if (percent > 0) {
    status = "active";
    label = "進行中";
  } else if (isRecent) {
    status = "new";
    label = "剛建立";
  }
  if (c.status === "paused") {
    status = "paused";
    label = "暫停中";
  } else if (c.status === "done") {
    status = "complete";
    label = "已實現";
  } else if (c.status === "archived") {
    status = "archived";
    label = "已封存";
  }
  const rhythm = periodRhythm(c, localDate());
  const last = lastCheckin(c);
  return `<button type="button" class="saved-card" data-action="open" data-id="${c.id}" data-status="${status}">
    <span class="saved-card-kicker">
      <span class="saved-state">${label}</span>
      <time datetime="${c.updatedAt}" title="最後更新">${chartDate.format(new Date(c.updatedAt))}</time>
    </span>
    <strong>${escape(c.goal)}</strong>
    <span class="saved-progress">
      ${savedMetric("支柱展開", expanded, 8, "pillars")}
      ${savedMetric("整體進度", percent, 100, "actions", "%")}
    </span>
    ${expanded ? `<span class="saved-rhythm">本期節奏 ${rhythm.done}/${rhythm.total} · ${last ? `最近打卡 ${last.slice(5).replace("-", "/")}` : "還沒打卡"}</span>` : ""}
    ${c.deadline ? `<span class="saved-deadline">期限 ${escape(c.deadline)}</span>` : ""}
  </button>`;
}

type BranchProgress = ReturnType<typeof progress>["branches"];
let previousStructure: { id: string; confirmed: boolean[] } | undefined;

function structureProgress(chart: Chart, branches: BranchProgress) {
  const confirmed = branches.map(({ total, stale }) => total > 0 && !stale);
  const previous = previousStructure?.id === chart.id ? previousStructure.confirmed : confirmed;
  previousStructure = { id: chart.id, confirmed };
  const cells = POS.map((index) => {
    if (index === -1) return '<li class="heatmap-core" aria-hidden="true"><span></span></li>';
    const { total, done, percent, stale } = branches[index];
    const label = stale ? "待確認" : total ? `${percent}%` : "未展開";
    const state = stale ? "review" : total ? "ready" : "waiting";
    const detail = `${chart.subGoals[index].title}，${total ? `累積進度 ${percent}%，已達成 ${done} / 8 項行動${stale ? "，支柱待確認" : ""}` : "未展開"}`;
    return `<li class="heatmap-cell${confirmed[index] && !previous[index] ? " raised" : ""}" data-state="${state}"
      style="--heat: ${10 + percent * 0.9}%" title="${escape(detail)}">
      <span class="sr-only">${escape(detail)}</span>
      <span aria-hidden="true">0${index + 1}</span>
      <b aria-hidden="true">${label}</b>
    </li>`;
  });
  return `<div class="structure-progress">
    <div class="heatmap-heading"><h3>支柱進度</h3><p>已確認 ${confirmed.filter(Boolean).length} / 8 個支柱</p></div>
    <ol class="structure-pillars" aria-label="八個支柱的累積進度" role="list">${cells.join("")}</ol>
  </div>`;
}
function streakText(dates: string[]) {
  const s = weeklyStreak(dates, localDate());
  return `本週打卡 ${s.thisWeek}/${s.target} 天${s.weeks ? ` · 連續達標 ${s.weeks} 週` : ""}`;
}
/** A year of check-ins, one square per day, darker for more check-ins. */
function yearPanel(c: Chart) {
  const today = localDate();
  const year = yearOfCheckins(checkinDates(c), today);
  if (!year.active && !Object.keys(c.expansions).length) return "";
  const level = (n: number) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4);
  const cells = year.days
    .map((d) => `<i data-level="${level(d.count)}" title="${d.date} · ${d.count} 次"></i>`)
    .join("");
  return `<div class="year-panel">
    <div class="heatmap-heading"><h3>一年累積</h3><p>${year.active} 天有打卡</p></div>
    <div class="year-grid" role="img" aria-label="過去一年有 ${year.active} 天打卡">${cells}</div>
  </div>`;
}
function progressHeading(c: Chart, p: ReturnType<typeof progress>) {
  const rhythm = periodRhythm(c, localDate());
  const span = goalSpan(c);
  return `<div class="progress-heading"><b>整體進度 ${p.percent}%</b><span>本期節奏 ${rhythm.done}/${rhythm.total}（${phaseLabel[rhythm.phase]}）</span><span>累積打卡 ${p.checkins} 次</span><span>已達成 ${p.done}/64 項</span><span title="每週有 3 天打卡就算達標，其他日子是休息日">${streakText(checkinDates(c))}</span></div>
  <div class="progress-span">${span.start} → ${span.end}${span.estimated ? "（推算，可在「編輯目標」設定目標日期）" : ""}</div>`;
}
function renderChart() {
  const c = current!,
    p = progress(c);
  app.innerHTML = `<div class="chart-toolbar"><button class="quiet" data-action="home">← 我的曼陀羅表</button><div class="toolbar-actions">${statusButtons(c)}<button data-action="editMeta">編輯目標</button><button data-action="regenAll">整張重新生成</button><button data-action="delete" class="danger">刪除</button></div></div><div class="chart-outline"><b>01 目標定位</b><i></i><b>02 八個支柱</b><i></i><span>${p.expanded ? "03 行動拆解" : "03 等待展開"}</span><i></i><span>04 檢視成果</span></div><div class="chart-heading"><div><div class="eyebrow">YOUR NORTH STAR</div><h1>${escape(c.goal)}</h1><div class="context-summary">${
    [
      ["期限", c.deadline],
      ["起點", c.currentState],
      ["限制", c.constraints],
      ["每週可投入", c.weeklyHours !== undefined ? `${c.weeklyHours} 小時` : ""],
    ]
      .filter((s) => s[1])
      .map((s) => `<span>${s[0]}：${escape(s[1])}</span>`)
      .join("") || "<span>尚未設定定位資訊，可隨時編輯目標補充。</span>"
  }</div></div><div class="chart-progress">${progressHeading(c, p)}<div class="progress-track" role="progressbar" aria-label="整體進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.percent}"><i style="width:${p.percent}%"></i></div></div></div>
    ${c.stale.length ? '<div class="stale-warning">上層目標或支柱已修改，部分行動需要重新檢查。舊內容仍保留，確認適用或重新生成後即可更新。</div>' : ""}
    ${selected === null && !wholeBoard ? (isActiveWish(c) ? phasePanel(c) + todayPanel(c) + watchPanel(c) + reviewPanel(c) : statusPanel(c)) : ""}
    <div class="chart-layout">
      <section>${selected !== null ? '<div id="branchArea"></div>' : wholeBoard ? renderWholeBoard(c) : overviewGrid(c, p.branches)}</section>
      <aside class="chart-aside">
        ${structureProgress(c, p.branches)}
        ${yearPanel(c)}
        ${loadSummary(c)}
        <div class="chart-aside-actions">
          <button data-action="export">匯出曼陀羅表 ↗</button>
          <button data-action="shareCard" ${p.expanded ? "" : "disabled"}>分享進度卡 ↗</button>
          <button data-action="shareLink" ${p.expanded ? "" : "disabled"}>${c.share ? "公開連結 · 分享中" : "建立公開連結"} ↗</button>
          <button data-action="worlds" ${p.expanded < 8 || c.stale.length ? "disabled" : ""}>前往灯火の八咫 ↗</button>
        </div>
        ${guest() ? accountNotice() : ""}
        ${p.expanded < 8 || c.stale.length ? `<p class="note">${p.expanded < 8 ? "展開八個支柱後，即可前往 3D 浮島。" : "先確認修改過的支柱，再前往浮島。"}</p>` : ""}
      </aside>
    </div>`;
  renderBranch();
}
let wholeBoard = false;

function animateBoard(element: HTMLElement, from: DOMRect) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !element.animate) return;
  const to = element.getBoundingClientRect();
  if (!from.width || !from.height || !to.width || !to.height) return;
  element.animate(
    [
      { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.38 },
      { transformOrigin: "0 0", transform: "none", opacity: 1 },
    ],
    { duration: 280, easing: "cubic-bezier(.22,.8,.25,1)" },
  );
}

function renderWholeBoard(chart: Chart) {
  return `<div class="whole-board" aria-label="完整曼陀羅表"><svg class="whole-arrows" viewBox="${boardViewBox}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs><linearGradient id="whole-pillar-direction"><stop stop-color="#8aafd5" stop-opacity="0"/><stop offset=".6" stop-color="#8aafd5" stop-opacity=".24"/><stop offset="1" stop-color="#a8ccff" stop-opacity=".57"/></linearGradient></defs>${pillarArrows("whole-pillar-direction")}</svg>${POS.map((pillar) => {
    const cells = POS.map((action) => {
      if (pillar === -1 && action === -1) {
        return `<button class="whole-goal core-goal" data-action="wholeBoard" aria-expanded="true"><strong>${escape(chart.goal)}</strong><small>收合 ↙</small></button>`;
      }
      if (pillar === -1 || action === -1) {
        return `<div class="whole-pillar"><strong>${escape(chart.subGoals[pillar === -1 ? action : pillar].title)}</strong></div>`;
      }
      const item = chart.expansions[pillar]?.[action];
      const done = isComplete(chart, pillar + ":" + action, item);
      return `<div class="${done ? "whole-done" : ""}"><span>${done ? "✓ " : ""}${item ? escape(item.title) : "—"}</span></div>`;
    });
    return `<div class="whole-group${pillar === -1 ? " whole-core" : ""}">${cells.join("")}</div>`;
  }).join("")}</div>`;
}

function overviewGrid(c: Chart, branches: BranchProgress) {
  const cells = POS.map((i) => {
    if (i === -1) return `
      <button class="cell center core-goal" data-action="wholeBoard" aria-expanded="false">
        <small>終極目標</small>
        <strong>${escape(c.goal)}</strong>
        <small>展開完整表 ↗</small>
      </button>`;
    const pillar = c.subGoals[i];
    const { total, done, stale } = branches[i];
    const firstStep = c.expansions[i]?.find((a) => a.startHere);
    const status = stale ? "待確認" : total ? `${done}/8 已檢核` : "尚未展開";
    return `<button class="cell" data-action="selectPillar" data-index="${i}">
      <span class="cell-number">支柱 0${i + 1}</span>
      <strong>${escape(pillar.title)}</strong>
      <span class="cell-description">${escape(pillar.description || pillar.actionHint)}</span>
      ${firstStep ? `<span class="first-step">第一步：${escape(firstStep.title)}</span>` : ""}
      <small>${status} <span aria-hidden="true">↗</span></small>
    </button>`;
  });
  return `<div class="grid overview-grid" role="group" aria-label="第一層曼陀羅九宮格">${cells.join("")}</div>`;
}
function renderBranch() {
  if (selected === null) return;
  const el = $("#branchArea");
  const c = current!,
    i = selected,
    p = c.subGoals[i],
    atoms = c.expansions[i],
    ctx = c.pillarContexts[i] ?? {
      deadline: "",
      currentState: "",
      constraints: "",
    };
  const anchor = 8 - POS.indexOf(i);
  const center = atoms
    ? `<button type="button" class="cell center" data-action="collapse"><small>行動支柱</small><strong>${escape(p.title)}</strong><small class="center-return">← 返回終極目標</small></button>`
    : `<button type="button" class="cell center" data-action="expand"><small>PILLAR 0${i + 1}</small><strong>${escape(p.title)}</strong><small>展開八項行動 ↗</small></button>`;
  const grid = atoms ? `<div class="grid" aria-label="第二層原子行動九宮格">${POS.map((j) => (j === -1 ? center : `<button class="cell ${actionIndex === j ? "selected" : ""} ${isComplete(c, i + ":" + j, atoms[j]) ? "completed" : ""}" data-action="selectAtom" data-index="${j}" aria-controls="atomDetail" aria-expanded="${actionIndex === j}"><span class="cell-number">0${j + 1} / ${atoms[j].kind === "capability" ? "原子能力" : "原子行動"}</span>${atoms[j].startHere ? startHereTag : ""}<strong>${escape(atoms[j].title)}</strong><p>${escape(atoms[j].detail)}</p>${atomMeta(atoms[j])}<small>${cellStatus(c, i + ":" + j, atoms[j])}</small></button>`)).join("")}</div>` : `<div class="grid" aria-label="尚未展開的行動九宮格">${POS.map((j) => j === -1 ? center : '<div class="cell empty-atom" aria-hidden="true"></div>').join("")}</div>`;
  const mini = `<button class="overview-mini" data-action="collapse" aria-label="返回第一層曼陀羅九宮格"><span class="mini-grid" aria-hidden="true">${POS.map((j) => `<i class="${j === i ? "mini-active" : j === -1 ? "mini-center" : ""}"></i>`).join("")}</span><span>返回總覽</span></button>`;
  el.innerHTML = `
    <section class="branch" id="branch">
      <div class="branch-board">
        ${grid}
        <div class="overview-dock" data-column="${anchor % 3}" data-row="${Math.floor(anchor / 3)}">${mini}</div>
      </div>
      <aside id="pillarDetail" class="detail-panel pillar-panel" aria-labelledby="pillarDetailTitle" ${pillarDetailOpen ? "" : "hidden"}>
        <div class="detail-panel-heading">
          <span class="badge">支柱 0${i + 1}</span>
          <button type="button" class="detail-panel-close" data-action="closePillarDetail" aria-label="關閉支柱說明">×</button>
          <h3 id="pillarDetailTitle" tabindex="-1">${escape(p.title)}</h3>
        </div>
        <div class="detail-panel-body">
          ${p.description ? `<h4>與目標的關聯</h4><p>${escape(p.description)}</p>` : ""}
          ${p.actionHint ? `<div class="criterion"><b>可以先這樣做</b>${escape(p.actionHint)}</div>` : ""}
        </div>
      </aside>
      ${atoms ? '<aside id="atomDetail" class="detail-panel" aria-labelledby="atomDetailTitle" hidden></aside>' : ""}
      <div class="branch-controls">
        <button type="button" data-action="showPillarDetail" aria-controls="pillarDetail" aria-expanded="${pillarDetailOpen}">查看支柱說明</button>
        <button data-action="editPillar">編輯支柱</button>
        <button data-action="regenPillar">重新生成此支柱</button>
      </div>
      <div class="local-context">
        <h4>為這個支柱補充條件</h4>
        <p>留空會沿用終極目標的設定。局部條件會和整體限制一起交給 AI 分析。</p>
        ${contextFields("pillar", ctx, true)}
        <div class="inline-buttons">
          <button class="primary" data-action="expand">${atoms ? "重新拆解八項內容" : "展開八項原子行動／能力"} ↗</button>
          <button data-action="saveContext">儲存支柱條件</button>
        </div>
      </div>
      ${c.stale.includes(i) ? '<div class="stale-warning">這個支柱的上層內容已更新。請重新檢查下面的行動是否仍適用。 <button data-action="reviewed">已檢查，保留這些行動</button></div>' : ""}
    </section>`;
  if (atoms) renderAtom();
  if (pillarDetailOpen) positionDetailPanel();
}

function positionDetailPanel() {
  const panel = document.querySelector<HTMLElement>(".detail-panel:not([hidden])");
  if (!panel) return;
  if (matchMedia("(max-width: 760px)").matches) {
    panel.removeAttribute("style");
    return;
  }
  const rail = $(".chart-aside").getBoundingClientRect();
  const anchor = $(panel.id === "atomDetail" ? ".branch-board .cell.selected" : "#branchArea").getBoundingClientRect();
  const bottom = document.documentElement.clientHeight - 16;
  panel.style.left = `${rail.left}px`;
  panel.style.width = `${rail.width}px`;
  panel.style.top = `${Math.max(16, Math.min(anchor.top, bottom - panel.offsetHeight))}px`;
}

function setPillarDetail(open: boolean) {
  pillarDetailOpen = open;
  $("#pillarDetail").hidden = !open;
  $("[data-action=showPillarDetail]").setAttribute("aria-expanded", String(open));
  if (open) positionDetailPanel();
}

function closePillarDetail() {
  setPillarDetail(false);
  const trigger = $("[data-action=showPillarDetail]");
  const rect = trigger.getBoundingClientRect();
  const target = rect.top >= 0 && rect.bottom <= window.innerHeight ? trigger : $(".overview-mini");
  target.focus({ preventScroll: true });
}

function renderAtom() {
  const panel = $("#atomDetail");
  document.querySelectorAll<HTMLElement>("[data-action=selectAtom]").forEach((cell) => {
    const active = Number(cell.dataset.index) === actionIndex;
    cell.classList.toggle("selected", active);
    cell.setAttribute("aria-expanded", String(active));
  });
  if (selected === null || actionIndex === null) {
    panel.hidden = true;
    panel.replaceChildren();
    return;
  }
  const c = current!;
  const atom = c.expansions[selected][actionIndex];
  const key = selected + ":" + actionIndex;
  const habit = isHabit(atom);
  const today = localDate();
  const done = habit ? checkedInToday(c, key, today) : !!c.doneActions[key];
  const history = c.checkins[key] ?? [];
  panel.innerHTML = `
    <div class="detail-panel-heading">
      <span class="badge">${atom.kind === "capability" ? "原子能力" : "原子行動"}</span>
      <button type="button" class="detail-panel-close" data-action="closeAtom" aria-label="關閉行動詳情">×</button>
      <h3 id="atomDetailTitle" tabindex="-1">${escape(atom.title)}</h3>
    </div>
    <div class="detail-panel-body">
      ${atom.startHere ? startHereTag : ""}${atomMeta(atom)}
      <h4>具體做法</h4>
      <p>${escape(atom.detail)}</p>
      <div class="criterion"><b>${atom.kind === "capability" ? "驗證標準" : "完成標準"}</b>${escape(atom.criterion)}</div>
      ${habit ? checkinSummary(c, key, atom, today, history) : ""}
      ${notesBlock(c, key, done)}
    </div>
    <div class="detail-panel-actions">
      <button type="button" data-action="toggleDone" class="${done ? "" : "amber"}" aria-pressed="${done}">${habit ? (done ? "取消今天打卡" : "✓ 今天打卡") : done ? "取消完成標記" : "✓ 標記完成"}</button>
      <button type="button" data-action="editAtom">編輯內容</button>
    </div>`;
  panel.hidden = false;
  positionDetailPanel();
}

function notesBlock(c: Chart, key: string, doneToday: boolean) {
  const notes = Object.fromEntries(actionNotes(c, key).map((n) => [n.date, n.text]));
  const amounts = c.amounts?.[key] ?? {};
  const photos = c.photos?.[key] ?? {};
  const dates = [...new Set([...Object.keys(notes), ...Object.keys(amounts), ...Object.keys(photos)])].sort().reverse();
  if (!dates.length && !doneToday) return "";
  const today = localDate();
  const written = !!(c.notes?.[key]?.[today] || amounts[today] || photos[today]);
  return `<div class="action-notes">
    <h4>紀錄</h4>
    ${dates
      .slice(0, 5)
      .map((d) => {
        const amount = amounts[d] ? `<b>${amounts[d][0]} ${escape(amounts[d][1])}</b>` : "";
        return `<p${photos[d] ? ' class="with-photo"' : ""}>${photos[d] ? photoThumb(c, photos[d], d) : ""}<span><small>${d}</small>${amount}${amount && notes[d] ? " · " : ""}${notes[d] ? escape(notes[d]) : ""}</span></p>`;
      })
      .join("")}
    ${doneToday ? `<button type="button" data-action="noteFor" data-chart="${c.id}" data-key="${key}">✎ ${written ? "修改今天的紀錄" : "記下數量、心得或照片"}</button>` : ""}
  </div>`;
}
function checkinSummary(c: Chart, key: string, atom: Atom, today: string, history: string[]) {
  const { count, target, ratio, complete } = actionProgress(c, key, atom);
  return `<div class="checkin-history">
    <p><b>${complete ? "已達成" : "累積"} ${count} / ${target} 次</b>（${phaseLabel[atom.phase ?? 1]}目標）</p>
    <div class="progress-track" role="progressbar" aria-label="這項行動的累積進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><i style="width:${ratio * 100}%"></i></div>
    <p>近 7 天 ${recentCheckins(c, key, today)} 次${history.length ? ` · 最近 ${history.reduce((a, b) => (a > b ? a : b))}` : ""}</p>
  </div>`;
}
function closeAtomDetail() {
  const cell = document.querySelector<HTMLElement>(".branch-board [data-action=selectAtom].selected");
  actionIndex = null;
  renderAtom();
  cell?.focus({ preventScroll: true });
}
function show(html: string, cls = "") {
  dialog.className = cls;
  content.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
function modal(title: string, body: string, footer = "") {
  return `<div class="modal-inner"><div class="modal-header"><h2>${title}</h2><button data-action="close" aria-label="關閉視窗">×</button></div>${body}${footer ? `<div class="modal-footer">${footer}</div>` : ""}</div>`;
}
function rememberCharts() {
  const owner = guest() ? null : ownerKey();
  if (owner) saveSnapshot(owner, charts);
}
function showOffline() {
  const connection = $("#connection");
  const owner = ownerKey();
  const waiting = owner ? pendingCount(owner) : 0;
  connection.dataset.state = "pending";
  connection.textContent = waiting ? `離線中 · ${waiting} 筆打卡待同步` : "離線中";
}
async function postCheckins(chartId: string, ops: CheckinOp[]) {
  const result = await api<{ chart: Chart }>(`/api/charts/${chartId}/checkins`, {
    method: "POST",
    body: JSON.stringify({ ops }),
  });
  return chartSchema.parse(result.chart);
}
/**
 * Records check-ins. Members send single ops the server merges, so another
 * device's changes are never overwritten; offline, they wait on this device.
 */
async function sendCheckins(c: Chart, ops: CheckinOp[]) {
  if (guest()) {
    const saved = await saveChart(applyCheckins(c, ops).chart);
    celebration = milestonesBetween(c, saved);
    return saved;
  }
  const owner = ownerKey();
  try {
    if (offlineOwner) throw new TypeError("offline");
    const saved = await postCheckins(c.id, ops);
    replaceChart(saved);
    rememberCharts();
    celebration = milestonesBetween(c, saved);
    return saved;
  } catch (error) {
    if (!owner || !isNetworkError(error)) throw error;
    enqueue(owner, c.id, ops);
    const local = applyCheckins(c, ops).chart;
    replaceChart(local);
    showOffline();
    celebration = [];
    toast("目前離線，打卡先記在這台裝置，連線後會自動同步。");
    return local;
  }
}
async function saveChart(c: Chart, expected: number | null = c.revision) {
  if (busy) throw Error("上一個儲存尚未完成，請稍候。");
  busy = true;
  try {
    const result = await api("/api/charts", {
      method: "PUT",
      body: JSON.stringify({ chart: c, expected }),
    });
    const saved = chartSchema.parse(result.chart);
    charts = charts.filter((x) => x.id !== saved.id);
    charts.unshift(saved);
    if (current?.id === saved.id) current = saved;
    rememberCharts();
    if (expected === null) await refreshAllowance();
    return saved;
  } finally {
    busy = false;
  }
}
function goHome() {
  wholeBoard = false;
  pillarDetailOpen = false;
  actionIndex = null;
  if (current) {
    current = null;
    selected = null;
    history.replaceState(null, "", location.pathname);
  }
  renderHome();
}
function openChart(id: string) {
  wholeBoard = false;
  pillarDetailOpen = false;
  current = charts.find((c) => c.id === id) ?? null;
  selected = null;
  actionIndex = null;
  history.replaceState(null, "", "#" + id);
  render();
  window.scrollTo({ top: 0, behavior: "instant" });
}
type Pending = {
  input: Generation & { operation: Operation };
  base: Chart | null;
  context?: Context;
  createdAt: number;
};
let pending: Pending | null = null,
  pendingTimer: number | undefined,
  candidate: unknown = null;
let finishing = false;
function outputFormat(op: Operation) {
  return op === "expand"
    ? '{"actions":[{"title":"動詞開頭的行動或具體能力","detail":"具體做法","kind":"action 或 capability","criterion":"完成或驗證標準","minutes":15,"frequency":"once、daily、weekly 或 monthly","phase":1,"startHere":false}]}（actions 必須恰好八項，startHere 恰好一項為 true）'
    : op === "pillar"
      ? '{"subGoal":{"title":"支柱名稱","description":"與終極目標的關聯","actionHint":"一個具體行動範例"}}'
      : '{"subGoals":[{"title":"支柱名稱","description":"與終極目標的關聯","actionHint":"一個具體行動範例"}]}（subGoals 必須恰好八項）';
}
function openPrompt(op: Operation) {
  if (guest() && op !== "create") {
    showLimit("TRIAL_LIMIT");
    return;
  }
  if (pending) {
    showPending();
    return;
  }
  const c = op === "create" ? draft : current!;
  const full = ready && op !== "expand";
  const local = op === "expand" || (op === "pillar" && full)
    ? readContext("pillar")
    : undefined;
  pending = {
    input: {
      requestId: crypto.randomUUID(),
      ...(cloud && current && op !== "create" ? { chartId: current.id } : {}),
      operation: op,
      ...(full ? { full: true as const } : {}),
      ...{
        goal: c.goal,
        deadline: c.deadline,
        currentState: c.currentState,
        constraints: c.constraints,
        ...(c.weeklyHours !== undefined ? { weeklyHours: c.weeklyHours } : {}),
        ...(c.targetDate ? { targetDate: c.targetDate } : {}),
      },
      note: "",
      ...(op !== "create"
        ? { subGoals: structuredClone(current!.subGoals) }
        : {}),
      ...(op === "pillar" || op === "expand" ? { index: selected! } : {}),
      ...(local ? { pillarContext: local } : {}),
    },
    base: op === "create" ? null : structuredClone(current),
    context: local,
    createdAt: Date.now(),
  };
  candidate = null;
  if (op === "create" && full) void startGeneration();
  else renderPrompt();
}
/** The same prompts the server will build, plus the JSON shape for external models. */
function promptPreview(input: Pending["input"]) {
  const prompt = generationPrompt(input);
  return {
    system: prompt.system,
    user: prompt.user + "\n\n回傳 JSON 格式：" + outputFormat(input.operation),
  };
}
function renderPrompt() {
  const p = pending!;
  const preview = promptPreview({ ...p.input, note: "" });
  const name = {
    create: "生成八個行動支柱",
    all: p.input.full ? "重新生成整張曼陀羅表" : "重新生成八個支柱",
    pillar: "為這一格換個方向",
    expand: "拆解八項原子行動／能力",
  }[p.input.operation];
  show(
    modal(
      name,
      `<p>你的目標與兩層條件已整理成 Prompt。可以直接生成，也可以補充說明給 AI 參考。</p>${!ready ? '<div class="notice">AI 尚未完成連線。可先試用範例，或複製 Prompt 到外部模型，再貼回 JSON 結果。</div>' : ""}<details><summary>教練指引（System Prompt）</summary><textarea id="systemPrompt" class="prompt-editor prompt-system" readonly aria-label="教練系統指引">${escape(preview.system)}</textarea></details><div class="prompt-row" style="margin-top:17px"><label for="userPrompt" class="label">這次要交給 AI 的資訊</label><button data-action="copyPrompt">複製完整 Prompt</button></div><textarea id="userPrompt" class="prompt-editor" readonly aria-label="使用者 Prompt">${escape(preview.user)}</textarea><label for="promptNote" class="label" style="margin-top:14px;display:block">補充說明（選填）</label><textarea id="promptNote" class="prompt-editor" maxlength="1000" placeholder="例如：偏好晨間練習、已有日文課本、希望多一些口說練習" aria-label="給 AI 的補充說明">${escape(p.input.note ?? "")}</textarea><p class="note">教練指引與任務由系統產生；補充說明最多 1000 字，會作為規劃參考交給 AI。</p><div id="promptError" role="alert" class="modal-error"></div><details class="external"><summary>使用外部 LLM：貼入生成結果</summary><p class="note">請貼上符合上方格式的 JSON；採用前會檢查結構與項目數。</p><textarea id="externalJson" aria-label="外部模型 JSON 結果" placeholder='{"subGoals": [...]}'></textarea><button data-action="externalResult">驗證並預覽結果</button></details>`,
      `<button data-action="cancelPrompt">取消</button><button class="primary" data-action="runGeneration" ${!ready ? "disabled" : ""}>交給 AI 生成 ↗</button>`,
    ),
  );
}
function syncPrompt() {
  if (!pending) return;
  if (document.querySelector("#promptNote"))
    pending.input.note = $<HTMLTextAreaElement>("#promptNote").value.slice(0, 1000);
}
async function startGeneration() {
  syncPrompt();
  if (!pending) return;
  if (sessionStorage.getItem("mandala-pending")) return;
  pending.createdAt = Date.now();
  sessionStorage.setItem("mandala-pending", JSON.stringify(pending));
  showPending();
  const id = pending.input.requestId;
  if (pending.input.full) void pollPending();
  try {
    const job = await api("/api/generations", {
      method: "POST",
      body: JSON.stringify(pending.input),
    });
    if (pending?.input.requestId !== id) return;
    if (job.state === "succeeded") {
      await finishGeneration(job.payload);
    } else if (job.state === "failed") generationError(job.error);
    else pollPending();
  } catch (e) {
    if (pending?.input.requestId !== id) return;
    const msg = (e as Error).message;
    if (e instanceof AppProblem && (e.code === "TRIAL_LIMIT" || e.code === "GOAL_LIMIT")) {
      clearPendingTimer();
      sessionStorage.removeItem("mandala-pending");
      pending = null;
      await refreshAllowance();
      showLimit(e.code, e.message);
      return;
    }
    if (msg.includes("尚未完成模型") || msg.includes("生成頻率")) {
      generationError(msg);
    } else {
      pollPending();
      const status = document.querySelector("#waitStatus");
      if (status)
        status.textContent =
          "連線可能中斷，正在核對這次生成狀態。原內容仍保留。";
    }
  }
}
async function finishGeneration(payload: unknown) {
  if (!pending || finishing) return;
  finishing = true;
  clearPendingTimer();
  const request = pending;
  try {
    setRacePhase("done");
    if (request.input.operation === "create" && request.input.full) {
      const plan = fullPlanOutput.parse(payload);
      const now = new Date().toISOString();
      const id = request.input.requestId;
      let saved = charts.find((chart) => chart.id === id);
      if (!saved) {
        try {
          saved = await saveChart(chartSchema.parse({
            id,
            goal: request.input.goal,
            deadline: request.input.deadline,
            currentState: request.input.currentState,
            constraints: request.input.constraints,
            weeklyHours: request.input.weeklyHours,
            targetDate: request.input.targetDate,
            subGoals: plan.subGoals,
            expansions: planExpansions(plan),
            revision: 0,
            createdAt: now,
            updatedAt: now,
          }), null);
        } catch (error) {
          if (pending !== request) return;
          // A lost response can leave a successfully saved chart on the server.
          const result = await api("/api/charts/" + id).catch(() => null);
          if (pending !== request) return;
          if (!result) {
            generationError("生成已完成，但目前無法儲存。請按「重新檢查狀態」再試，無須重新生成。", true);
            return;
          }
          saved = chartSchema.parse(result.chart);
          charts = [saved, ...charts.filter((chart) => chart.id !== id)];
        }
      }
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        await new Promise((resolve) => setTimeout(resolve, 450));
      if (pending !== request) return;
      sessionStorage.removeItem("mandala-pending");
      pending = null;
      undo = null;
      dialog.close();
      openChart(saved.id);
      toast(guest()
        ? cloud?.publishableKey ? "已生成完整試用目標，已存在這台裝置。註冊後可同步到雲端。" : "已生成完整試用目標，已存在這台裝置的瀏覽器。"
        : "已儲存八個支柱與六十四項行動。");
    } else {
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        await new Promise((resolve) => setTimeout(resolve, 450));
      if (pending !== request) return;
      candidate = payload;
      sessionStorage.removeItem("mandala-pending");
      renderCandidate();
    }
  } finally {
    finishing = false;
  }
}

function setRacePhase(phase: "actions" | "done") {
  const race = document.querySelector<HTMLElement>(".generation-race");
  if (!race || race.dataset.phase === phase) return;
  const runner = race.querySelector<HTMLElement>(".race-runner")!;
  runner.style.setProperty("--race-from", getComputedStyle(runner).left);
  race.dataset.phase = phase;
}

function showPending() {
  if (!pending) return;
  const creating = pending.input.operation === "create" && pending.input.full;
  show(
    modal(
      "正在為你的目標找方向",
      `<div class="waiting">
        <div class="generation-race" data-phase="pillars" aria-hidden="true">
          <div class="race-track"></div><div class="race-flag"></div>
          <div class="race-runner"><img src="/brand/runner.svg" alt="" width="80" height="92"></div>
        </div>
        <strong id="generationPhase" role="status">${pending.input.operation === "expand" ? "正在拆解八項行動" : pending.input.operation === "pillar" ? "正在尋找新的支柱方向" : "正在規劃八個支柱"}</strong>
        <p id="waitStatus">已等待 <span id="elapsed">${Math.floor((Date.now() - pending.createdAt) / 1000)}</span> 秒。${creating ? "兩層都完成後會自動開啟曼陀羅表。" : "完成後可預覽結果。"}</p>
      </div>`,
    ),
  );
  if (pendingTimer) clearInterval(pendingTimer);
  pendingTimer = window.setInterval(() => {
    const el = document.querySelector("#elapsed");
    if (el && pending)
      el.textContent = String(
        Math.floor((Date.now() - pending.createdAt) / 1000),
      );
  }, 1000);
}
function clearPendingTimer() {
  if (pendingTimer) clearInterval(pendingTimer);
  pendingTimer = undefined;
}
const polling = new Set<string>();
async function pollPending() {
  if (!pending || polling.has(pending.input.requestId)) return;
  const id = pending.input.requestId;
  polling.add(id);
  try {
    for (let n = 0; n < 65; n++) {
      if (pending?.input.requestId !== id) return;
      await new Promise((r) => setTimeout(r, 4000));
      if (pending?.input.requestId !== id || finishing) return;
      try {
        const job = await api("/api/generations/" + id);
        if (pending?.input.requestId !== id || finishing) return;
        if (job.state === "succeeded") {
          await finishGeneration(job.payload);
          return;
        }
        if (job.state === "failed") {
          generationError(job.error);
          return;
        }
        if (job.phase === "actions") {
          const phase = document.querySelector("#generationPhase");
          setRacePhase("actions");
          if (phase) phase.textContent = pending.input.operation === "pillar"
            ? "正在拆解這個支柱的八項行動"
            : "正在拆解六十四項行動";
        }
      } catch (e) {
        if ((e as Error).message.includes("找不到") && n > 2) {
          generationError("這次請求未成功送達，可以重試。原內容仍保留。");
          return;
        }
      }
    }
    generationError(
      "暫時無法確認生成結果。原內容仍保留，稍後可重新檢查這次請求。",
    );
  } finally {
    polling.delete(id);
  }
}
function generationError(message: string, saveOnly = false) {
  clearPendingTimer();
  show(
    modal(
      "這次生成尚未完成",
      `<div class="error-banner" role="alert">${escape(message)}</div><p>不會替換任何現有內容。</p>`,
      `<button data-action="abandonPending">放棄這次請求</button><button data-action="checkPending">重新檢查狀態</button>${saveOnly ? "" : pending?.input.operation === "create" && pending.input.full ? '<button data-action="retryFull" class="primary">重新生成</button>' : '<button data-action="retryPrompt" class="primary">調整 Prompt 後重試</button>'}`,
    ),
  );
}
function restorePending() {
  const raw = sessionStorage.getItem("mandala-pending");
  if (!raw) return;
  try {
    pending = JSON.parse(raw);
    if (!pending?.input.requestId) throw Error();
    showPending();
    pollPending();
  } catch {
    sessionStorage.removeItem("mandala-pending");
    pending = null;
  }
}
function normalizeOutput(op: Operation, raw: any) {
  if (op === "expand" && Array.isArray(raw?.actions))
    return {
      ...raw,
      actions: raw.actions.map((a: any) => ({
        ...a,
        kind: a.kind ?? "action",
        criterion: a.criterion ?? a.detail,
      })),
    };
  return raw;
}
function renderReplacementActions(actions: Atom[], label: string, open = false) {
  return `<details class="replacement-actions"${open ? " open" : ""}><summary>${label}</summary><ol>${actions.map((action) => `<li><strong>${action.startHere ? "★ " : ""}${escape(action.title)}</strong><p>${escape(action.detail)}</p>${atomMeta(action)}<small>驗證標準　${escape(action.criterion)}</small></li>`).join("")}</ol></details>`;
}
function renderCandidate() {
  if (!pending) return;
  const { operation: op, full } = pending.input;
  const plan = full && op === "all" ? fullPlanOutput.parse(candidate) : undefined;
  candidate = plan ?? (full && op === "pillar"
    ? fullPillarOutput.parse(candidate)
    : validateOutput(op, normalizeOutput(op, candidate)));
  const next: any = candidate;
  const actionsPreview = full && op === "pillar"
    ? renderReplacementActions(fullPillarOutput.parse(candidate).actions, "這個新支柱的八項行動", true)
    : "";
  const items: (Pillar | Atom)[] =
    op === "pillar"
      ? [next.subGoal]
      : op === "expand"
        ? next.actions
        : next.subGoals;
  const old: any[] =
    op === "create"
      ? []
      : op === "pillar"
        ? [pending.base!.subGoals[pending.input.index!]]
        : op === "expand"
          ? (pending.base!.expansions[pending.input.index!] ?? [])
          : pending.base!.subGoals;
  show(
    modal(
      "先看看，是否更接近你想要的方向",
      `<p>目前內容還沒改變。採用後才會儲存新結果，未採用的候選可以捨棄。</p>${op === "all" ? `<div class="notice">${plan ? "採用後會替換八個支柱和六十四項行動，並重設行動檢核與支柱的局部條件。" : "採用後會替換八個支柱，並清除原第二層、檢核紀錄與支柱的局部條件。"}採用後可立即復原一次。</div>` : op === "pillar" ? `<div class="notice">${pending.input.full ? "採用後會替換此支柱與八項行動，並重設此支柱的檢核紀錄。" : "採用後會替換此支柱，並清除這一格原有的第二層、局部條件與檢核紀錄。"}</div>` : op === "expand" && old.length ? '<div class="notice">採用後只替換此支柱的八項內容，重設此支柱的檢核紀錄。</div>' : ""}<div class="candidate-list">${items.map((p: any, i) => `<article class="candidate-card">${old[i] ? `<div class="compare-old"><small>目前內容</small><strong>　${escape(old[i].title)}</strong><p>${escape(old[i].detail ?? old[i].description)}</p></div>` : ""}<span class="new-label">CANDIDATE 0${i + 1}${p.kind ? " / " + (p.kind === "capability" ? "原子能力" : "原子行動") : ""}</span><h3>${escape(p.title)}</h3><p>${escape(p.description ?? p.detail)}</p>${p.actionHint ? `<p>行動範例：${escape(p.actionHint)}</p>` : ""}${p.criterion ? `<div class="criterion"><b>驗證標準</b>${escape(p.criterion)}</div>` : ""}${plan ? renderReplacementActions(plan.branches[i].actions, "查看八項新行動") : ""}</article>`).join("")}</div>${actionsPreview}<div id="candidateError" role="alert" class="modal-error"></div>`,
      `<button data-action="discardCandidate">保留舊內容，捨棄候選</button><button data-action="retryPrompt">修改 Prompt 再試一次</button><button data-action="applyCandidate" class="primary">採用並儲存 ↗</button>`,
    ),
  );
}
let undo: { before: Chart; afterRevision: number } | null = null;
async function adopt() {
  if (!pending) return;
  const p = pending;
  if (p.base) {
    const latest = await api("/api/charts/" + p.base.id);
    if (latest.chart.revision !== p.base.revision)
      throw Error(
        "原表已在另一個視窗更新。為避免蓋掉修改，請捨棄這次候選並重新載入。",
      );
    const c = applyCandidate(
      p.base,
      p.input.operation,
      candidate,
      p.input.index,
      p.context,
      p.input.full,
    );
    const saved = await saveChart(c, p.base.revision);
    undo = { before: p.base, afterRevision: saved.revision };
    current = saved;
    if (p.input.operation === "all") {
      selected = null;
      actionIndex = null;
      wholeBoard = false;
    }
  } else {
    const now = new Date().toISOString();
    const c = chartSchema.parse({
      id: crypto.randomUUID(),
      goal: p.input.goal,
      deadline: p.input.deadline,
      currentState: p.input.currentState,
      constraints: p.input.constraints,
      weeklyHours: p.input.weeklyHours,
      targetDate: p.input.targetDate,
      subGoals: (candidate as any).subGoals,
      expansions: {},
      doneActions: {},
      pillarContexts: {},
      stale: [],
      retired: [],
      status: "active",
      notes: {},
      amounts: {},
      gifts: [],
      photos: {},
      phaseExtension: 0,
      revision: 0,
      createdAt: now,
      updatedAt: now,
    });
    current = await saveChart(c, null);
    selected = null;
  }
  sessionStorage.removeItem("mandala-pending");
  pending = null;
  candidate = null;
  dialog.close();
  history.replaceState(null, "", "#" + current!.id);
  renderChart();
  toast("已採用新內容並儲存。");
  if (undo) {
    const button = document.createElement("button");
    button.textContent = "復原剛才的採用";
    button.dataset.action = "undo";
    button.className = "small-link";
    $("#toast").append("　", button);
    $("#toast").style.pointerEvents = "auto";
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      $("#toast").classList.remove("show");
      $("#toast").style.pointerEvents = "none";
    }, 16000);
  }
}
function showEdit(kind: "meta" | "pillar" | "atom") {
  const c = current!,
    editIndex = actionIndex,
    p = selected === null ? null : c.subGoals[selected],
    a = selected === null || editIndex === null ? null : c.expansions[selected]?.[editIndex];
  if (kind === "atom" && !a) return;
  let body = "";
  if (kind === "meta")
    body = `<label class="field"><span class="label">終極目標</span><textarea id="editGoal" maxlength="200" required>${escape(c.goal)}</textarea></label>${contextFields("edit", c)}<p class="note">修改目標或整體條件後，已展開的行動會標示為待檢查，內容仍保留。</p>`;
  if (kind === "pillar")
    body = `<label class="field"><span class="label">支柱名稱</span><input id="editTitle" required maxlength="60" value="${escape(p!.title)}"></label><label class="field"><span class="label">為何有助於終極目標？</span><textarea id="editDescription" maxlength="600">${escape(p!.description)}</textarea></label><label class="field"><span class="label">參考行動方向</span><textarea id="editHint" maxlength="600">${escape(p!.actionHint)}</textarea></label><p class="note">下層內容會保留，並標示為待檢查。</p>`;
  if (kind === "atom")
    body = `<label class="field"><span class="label">類型</span><select id="editKind"><option value="action" ${a!.kind === "action" ? "selected" : ""}>原子行動</option><option value="capability" ${a!.kind === "capability" ? "selected" : ""}>原子能力</option></select></label><label class="field"><span class="label">名稱</span><input id="editTitle" maxlength="80" required value="${escape(a!.title)}"></label><label class="field"><span class="label">具體做法</span><textarea id="editDetail" required maxlength="1000">${escape(a!.detail)}</textarea></label><label class="field"><span class="label">完成或驗證標準</span><textarea id="editCriterion" required maxlength="500">${escape(a!.criterion)}</textarea></label><div class="context-fields"><label class="field"><span class="label">頻率</span><select id="editFrequency"><option value="">未設定</option>${frequencies.map((f) => `<option value="${f}" ${a!.frequency === f ? "selected" : ""}>${frequencyLabel[f]}</option>`).join("")}</select></label><label class="field"><span class="label">每次分鐘數</span><input id="editMinutes" type="number" min="1" max="600" step="1" value="${a!.minutes ?? ""}"></label><label class="field"><span class="label">階段</span><select id="editPhase"><option value="">未設定</option>${[1, 2, 3].map((p) => `<option value="${p}" ${a!.phase === p ? "selected" : ""}>${phaseLabel[p]}</option>`).join("")}</select></label></div>`;
  show(
    modal(
      kind === "meta"
        ? "調整你的終極目標"
        : kind === "pillar"
          ? "編輯行動支柱"
          : "編輯原子行動／能力",
      `<form id="editForm" data-kind="${kind}">${body}<div id="editError" role="alert" class="modal-error"></div><div class="modal-footer"><button type="button" data-action="close">取消</button><button class="primary" type="submit">儲存修改</button></div></form>`,
    ),
  );
  $("#editForm").onsubmit = async (e) => {
    e.preventDefault();
    const copy = structuredClone(current!);
    if (kind === "meta") {
      copy.goal = $<HTMLTextAreaElement>("#editGoal").value.trim();
      delete copy.weeklyHours;
      delete copy.targetDate;
      Object.assign(copy, readContext("edit"));
      if (
        ["goal", "deadline", "currentState", "constraints", "weeklyHours"].some(
          (k) => (copy as any)[k] !== (current as any)[k],
        )
      )
        copy.stale = Object.keys(copy.expansions).map(Number);
    }
    if (kind === "pillar") {
      copy.subGoals[selected!] = {
        title: $<HTMLInputElement>("#editTitle").value.trim(),
        description: $<HTMLTextAreaElement>("#editDescription").value.trim(),
        actionHint: $<HTMLTextAreaElement>("#editHint").value.trim(),
      };
      if (
        JSON.stringify(copy.subGoals[selected!]) !==
          JSON.stringify(current!.subGoals[selected!]) &&
        copy.expansions[selected!] &&
        !copy.stale.includes(selected!)
      )
        copy.stale.push(selected!);
    }
    if (kind === "atom" && editIndex !== null) {
      copy.expansions[selected!][editIndex] = {
        title: $<HTMLInputElement>("#editTitle").value.trim(),
        detail: $<HTMLTextAreaElement>("#editDetail").value.trim(),
        kind: $<HTMLSelectElement>("#editKind").value as Atom["kind"],
        criterion: $<HTMLTextAreaElement>("#editCriterion").value.trim(),
      };
      const edited = copy.expansions[selected!][editIndex];
      const frequency = $<HTMLSelectElement>("#editFrequency").value;
      const minutes = Number($<HTMLInputElement>("#editMinutes").value);
      const phase = Number($<HTMLSelectElement>("#editPhase").value);
      if (frequency) edited.frequency = frequency as Frequency;
      if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 600) edited.minutes = minutes;
      if (phase) edited.phase = phase;
      if (c.expansions[selected!][editIndex].startHere !== undefined)
        edited.startHere = c.expansions[selected!][editIndex].startHere;
      if (!sameAtom(copy.expansions[selected!][editIndex], c.expansions[selected!][editIndex]))
        delete copy.doneActions[selected! + ":" + editIndex];
    }
    try {
      await saveChart(chartSchema.parse(copy));
      dialog.close();
      renderChart();
      if (kind === "atom")
        document.querySelector<HTMLElement>("#atomDetail [data-action=editAtom]")
          ?.focus({ preventScroll: true });
      toast("修改已儲存。");
    } catch (e) {
      $("#editError").textContent = (e as Error).message;
    }
  };
}
function downloadLink(url: string, label: string, primary = false) {
  return `<a class="button-link ${primary ? "primary" : ""}" href="${escape(url)}" target="_blank" rel="noopener">${label}</a>`;
}
function exportUrl(format: string, c: Chart = current!) {
  return `/api/charts/${c.id}/export.${format}${format === "pdf" ? "?revision=" + c.revision : ""}`;
}
async function preparePdf(button: HTMLElement) {
  const snapshot = structuredClone(current!);
  button.setAttribute("disabled", "");
  button.textContent = "正在產生 PDF…";
  const result = $("#pdfResult");
  result.textContent = "正在保留中文字型與排版，請稍候…";
  try {
    const font = await fetch("/fonts/noto-serif-tc-ui.woff2");
    if (!font.ok) throw Error("無法載入 PDF 字型，請重試。");
    const bytes = new Uint8Array(await font.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const image = new Image();
    image.src =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(svgChart(snapshot, btoa(binary)));
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = sheetWidth * 2;
    canvas.height = sheetHeight * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("瀏覽器無法產生圖片，請改用 SVG 下載。");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(Error("無法產生 PDF 圖片，請重試。")),
        "image/png",
      ),
    );
    if (png.size > 3_000_000) throw Error("PDF 圖片過大，請改用 SVG 下載。");
    const response = await fetch(exportUrl("pdf", snapshot), {
      method: "POST",
      headers: { "Content-Type": "image/png", ...await accountHeaders() },
      body: png,
      signal: AbortSignal.timeout(60000),
    });
    const body = await response.json();
    if (!response.ok) throw Error(body.error || "產生 PDF 失敗，請稍後重試。");
    result.innerHTML =
      downloadLink(body.url, "下載 PDF ↓", true) +
      '<p class="note">PDF 已產生。點擊上方連結下載；JSON 備份可用來還原編輯。</p>';
    button.textContent = "重新產生 PDF";
  } catch (e) {
    result.textContent = (e as Error).message || "PDF 產生失敗，請重試。";
    button.textContent = "重試產生 PDF";
  } finally {
    button.removeAttribute("disabled");
  }
}
const shareUrl = (c: Chart) => (c.share ? `${location.origin}/s/${c.share.token}` : "");
const SHARE_PUBLIC_NOTE =
  "拿到連結的人可以看到：目標、八個支柱名稱、行動完成數、近 7 天打卡與連續天數。不會公開行動內容、做法、起點、限制與每週時間。";
function replaceChart(chart: Chart) {
  charts = charts.map((x) => (x.id === chart.id ? chart : x));
  if (current?.id === chart.id) current = chart;
}
/** Uploads a fresh link-preview image. Sharing still works if this fails. */
async function uploadShareCard(c: Chart) {
  const blob = await drawOgCard(shareSummary(c, localDate()));
  const result = await api<{ chart: Chart }>(`/api/charts/${c.id}/share/card`, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
  replaceChart(result.chart);
}
function openShareLink() {
  const c = current!;
  if (guest()) {
    show(
      modal(
        "註冊後可建立公開連結",
        "<p>訪客的表格只存在這台裝置，別人無法透過連結看到。註冊並保存這份目標後，就能建立公開進度連結。</p>",
        cloud?.publishableKey ? '<button type="button" class="primary" data-action="signUp">免費註冊 ↗</button>' : "",
      ),
    );
    return;
  }
  if (!c.share) {
    show(
      modal(
        "建立公開進度連結",
        `<p>${SHARE_PUBLIC_NOTE}</p><p class="note">連結不會被搜尋引擎收錄，你可以隨時停止分享，舊連結會立即失效。</p>`,
        '<button type="button" data-action="close">取消</button><button type="button" class="primary" data-action="shareCreate">建立連結</button>',
      ),
    );
    return;
  }
  const url = shareUrl(c);
  show(
    modal(
      "公開進度連結",
      `<p>${SHARE_PUBLIC_NOTE}</p>
      <label class="label" for="shareUrl">分享連結</label>
      <div class="share-link-row"><input id="shareUrl" readonly value="${escape(url)}"><button type="button" data-action="shareCopy">複製</button></div>
      <p class="note">頁面上的數字會跟著你的進度即時更新。${c.share.card ? "" : "預覽圖產生後，貼到社群會顯示進度卡。"}</p>
      <div id="shareStatus" role="status" class="note"></div>`,
      `<button type="button" class="danger" data-action="shareStop">停止分享</button><a class="button-link" href="${escape(url)}" target="_blank" rel="noopener">開啟分享頁 ↗</a>${typeof navigator.share === "function" ? '<button type="button" class="primary" data-action="shareSend">分享…</button>' : ""}`,
    ),
  );
  // Keep the link-preview image in step with recent progress.
  if (!c.share.card || Date.parse(c.share.card) < Date.parse(c.updatedAt))
    void uploadShareCard(c)
      .then(() => {
        const status = document.querySelector("#shareStatus");
        if (status) status.textContent = "已更新預覽圖。";
      })
      .catch(() => {
        const status = document.querySelector("#shareStatus");
        if (status) status.textContent = "預覽圖暫時無法更新，分享頁仍可正常開啟。";
      });
}
function openExport() {
  if (guest()) {
    show(modal("匯出試用目標", `<div class="export-preview">${svgChart(current!)}</div>`,
      '<button data-action="trialJson">下載 JSON ↓</button><button data-action="trialSvg">下載 SVG ↓</button><button data-action="trialPrint">列印／PDF</button><button data-action="downloadIcs">加入行事曆 ↓</button>'));
    return;
  }
  show(
    modal(
      "讓你的計畫，看得見",
      `<p>PDF 與 SVG 供閱讀、分享；JSON 備份可匯入並繼續編輯；行事曆檔（.ics）會把目前階段的習慣加進你的行事曆。未展開的格子會保留標示。</p><div class="export-preview">${svgChart(current!)}</div><div id="pdfResult" class="download-result" role="status" aria-live="polite"></div>`,
      `${downloadLink(exportUrl("json"), "下載 JSON 備份 ↓")}<button data-action="preparePdf" class="primary">產生 PDF</button>${downloadLink(exportUrl("svg"), "下載 SVG ↓")}<button data-action="downloadIcs">加入行事曆 ↓</button>`,
    ),
  );
}
function openWorlds(raid = false) {
  if (busy) {
    toast("正在儲存行動進度，請稍候再開啟 3D。");
    return;
  }
  const c = current!;
  if (progress(c).expanded < 8 || c.stale.length) {
    toast("先完成八個支柱的拆解與檢查，再看立體成果。");
    return;
  }
  location.assign("/worlds/?chart=" + encodeURIComponent(c.id) + (guest() ? "&trial=1" : "") + (raid ? "&raid=1" : ""));
}
function migrateImported(raw: any): Chart {
  const m = structuredClone(raw);
  m.id =
    typeof m.id === "string" && /^[a-f0-9-]{36}$/.test(m.id)
      ? m.id
      : crypto.randomUUID();
  m.pillarContexts ??= {};
  m.stale ??= [];
  m.revision = 0;
  m.createdAt = m.createdAt || new Date().toISOString();
  m.updatedAt = m.updatedAt || m.createdAt;
  for (const list of Object.values(m.expansions ?? {}) as any[][])
    for (const a of list) {
      a.kind ??= "action";
      a.criterion ??= a.detail;
    }
  return chartSchema.parse(m);
}
function importBackup() {
  show(
    modal(
      "匯入曼陀羅表備份",
      `<p>支援本版 JSON 備份，或原版 getMandala 的完整 JSON。相同 ID 的表不會覆蓋。</p><input type="file" id="backupFile" accept="application/json,.json" aria-label="選擇 JSON 備份檔"><textarea id="backupJson" class="prompt-editor" style="margin-top:15px" aria-label="或直接貼上備份 JSON" placeholder="也可以在這裡貼上 JSON"></textarea><div id="importError" class="modal-error" role="alert"></div>`,
      `<button data-action="close">取消</button><button data-action="confirmImport" class="primary">驗證並匯入</button>`,
    ),
  );
}
function validateImportedCharts(raw: any) {
  const records = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.charts)
      ? raw.charts
      : raw.mandala
        ? [raw.mandala]
        : [raw];
  if (records.length > 100) throw Error("每次最多匯入 100 張表。");
  return records.map(migrateImported);
}
let deleting = false;
async function act(action: string, button: HTMLElement, keyboard = false) {
  if (action === "account" || action === "signUp") {
    if (!cloud?.publishableKey) return;
    const clerk = await bindAccount(cloud.publishableKey);
    if (dialog.open) dialog.close();
    if (clerk.user) {
      show(modal("帳號", "", '<button type="button" data-action="accountProfile">管理帳號</button><button type="button" data-action="signOut">登出</button>'));
    } else {
      // The dashboard can save the guest chart after authentication leaves its hash route.
      const returnHome = current ? "/" : undefined;
      if (action === "signUp")
        clerk.openSignUp({ forceRedirectUrl: returnHome, signInForceRedirectUrl: returnHome });
      else
        clerk.openSignIn({ forceRedirectUrl: returnHome, signUpForceRedirectUrl: returnHome });
    }
    return;
  }
  if (action === "accountProfile") {
    if (dialog.open) dialog.close();
    account?.openUserProfile();
    return;
  }
  if (action === "signOut") {
    button.setAttribute("disabled", "");
    try {
      await account?.signOut();
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "claimTrial") {
    const chart = readTrial();
    if (!cloud?.signedIn || !chart) return;
    const saved = charts.find((item) => item.id === chart.id) ?? await saveChart(chart, null);
    storeTrial(null);
    openChart(saved.id);
    toast("已保存試用目標，可從其他裝置繼續。");
    return;
  }
  if (action === "checkout") {
    button.setAttribute("disabled", "");
    try {
      const result = await api<{ url: string }>("/api/billing/checkout", { method: "POST" });
      sessionStorage.setItem("mandala-checkout-draft", JSON.stringify(draft));
      location.assign(result.url);
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "checkPurchase") {
    const id = new URL(location.href).searchParams.get("purchase");
    if (id) await showPurchase(id);
    return;
  }
  if (action === "trialJson" || action === "trialSvg") {
    const svg = action === "trialSvg";
    const text = svg ? svgChart(current!) : JSON.stringify({ version: 2, charts: [current] }, null, 2);
    const url = URL.createObjectURL(new Blob([text], { type: svg ? "image/svg+xml" : "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = svg ? "曼陀羅表.svg" : "曼陀羅表.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return;
  }
  if (action === "shareLink") {
    openShareLink();
    return;
  }
  if (action === "shareCreate") {
    button.setAttribute("disabled", "");
    try {
      const result = await api<{ chart: Chart }>(`/api/charts/${current!.id}/share`, { method: "POST" });
      replaceChart(result.chart);
      renderChart();
      openShareLink();
      toast("已建立公開連結。");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "shareCopy") {
    const input = $<HTMLInputElement>("#shareUrl");
    try {
      await navigator.clipboard.writeText(input.value);
      toast("已複製分享連結。");
    } catch {
      input.select();
      toast("請手動複製已選取的連結。");
    }
    return;
  }
  if (action === "shareSend") {
    try {
      await navigator.share({ title: current!.goal, text: "我的願望進度", url: shareUrl(current!) });
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast("無法開啟系統分享，請改用複製連結。");
    }
    return;
  }
  if (action === "shareStop") {
    button.setAttribute("disabled", "");
    try {
      const result = await api<{ chart: Chart }>(`/api/charts/${current!.id}/share`, { method: "DELETE" });
      replaceChart(result.chart);
      if (dialog.open) dialog.close();
      renderChart();
      toast("已停止分享，舊連結已失效。");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "downloadIcs") {
    const calendar = habitCalendar(current!, localDate());
    if (!calendar.count) {
      toast("目前階段沒有每天、每週或每月的習慣行動，不需要加入行事曆。");
      return;
    }
    const url = URL.createObjectURL(new Blob([calendar.text], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "願望習慣.ics";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast(`已下載 ${calendar.count} 個習慣，用行事曆 App 開啟即可加入。`);
    return;
  }
  if (action === "reviewPillar") {
    const index = Number(button.dataset.index);
    const today = localDate();
    const item =
      weeklyReview(current!, today).stuck.find((p) => p.pillar === index) ??
      pillarOpenReview(current!, index, today);
    if (!item.open.length) return;
    selected = index;
    actionIndex = null;
    pillarDetailOpen = true;
    renderChart();
    openPrompt("expand");
    if (pending?.input.operation === "expand" && pending.input.index === index && !pending.input.note) {
      pending.input.note = reviewNote(item);
      renderPrompt();
    }
    return;
  }
  if (action === "shareCard") {
    button.setAttribute("disabled", "");
    try {
      const blob = await drawShareCard(shareSummary(current!, localDate()));
      const file = new File([blob], "我的願望進度.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "我的願望進度" });
        } catch (e) {
          if ((e as Error).name !== "AbortError") throw e;
        }
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        toast("已下載進度卡，可以貼到社群或傳給朋友。");
      }
    } catch (e) {
      toast((e as Error).message || "無法產生分享卡。");
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "trialPrint") {
    window.print();
    return;
  }
  if (action === "focusGoal") {
    $("#goalInput").focus();
    return;
  }
  if (action === "close") {
    if (pending && !sessionStorage.getItem("mandala-pending")) {
      pending = null;
      candidate = null;
    }
    dialog.close();
    return;
  }
  if (action === "home") {
    if (current) goHome();
    document.getElementById("chartsTitle")?.focus({ preventScroll: true });
    document.getElementById("my-charts")?.scrollIntoView({ block: "start" });
    return;
  }
  if (action === "reload") {
    await load();
    return;
  }
  if (action === "example") {
    $<HTMLTextAreaElement>("#goalInput").value =
      examples[Number(button.dataset.index)];
    draft.goal = examples[Number(button.dataset.index)];
    $("#goalInput").focus();
    return;
  }
  if (action === "open") {
    openChart(button.dataset.id!);
    return;
  }
  if (action === "demo") {
    if (cloud) {
      location.assign("/worlds/");
      return;
    }
    button.setAttribute("disabled", "");
    try {
      const c = await saveChart(demoChart(), null);
      openChart(c.id);
      toast("已載入示範內容，未呼叫模型。這張範例可自由修改。");
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "wholeBoard") {
    wholeBoard = !wholeBoard;
    renderChart();
    $("[data-action=wholeBoard]").focus({ preventScroll: true });
    return;
  }
  if (action === "selectPillar") {
    const from = $(".chart-layout .grid").getBoundingClientRect();
    selected = Number(button.dataset.index);
    actionIndex = null;
    pillarDetailOpen = true;
    renderChart();
    const mini = $(".overview-mini");
    animateBoard(mini, from);
    (keyboard ? $("#pillarDetailTitle") : mini).focus({ preventScroll: true });
    return;
  }
  if (action === "collapse") {
    const from = $(".overview-mini").getBoundingClientRect();
    const index = selected;
    selected = null;
    actionIndex = null;
    pillarDetailOpen = false;
    renderChart();
    animateBoard($(".chart-layout .grid"), from);
    $(`[data-action="selectPillar"][data-index="${index}"]`).focus({ preventScroll: true });
    return;
  }
  if (action === "showPillarDetail") {
    if (actionIndex !== null) {
      actionIndex = null;
      renderAtom();
    }
    setPillarDetail(true);
    if (keyboard) $("#pillarDetailTitle").focus({ preventScroll: true });
    return;
  }
  if (action === "closePillarDetail") {
    closePillarDetail();
    return;
  }
  if (action === "selectAtom") {
    setPillarDetail(false);
    actionIndex = Number(button.dataset.index);
    renderAtom();
    if (keyboard) $("#atomDetailTitle").focus({ preventScroll: true });
    return;
  }
  if (action === "closeAtom") {
    closeAtomDetail();
    return;
  }
  if (action === "editMeta") {
    showEdit("meta");
    return;
  }
  if (action === "editPillar") {
    showEdit("pillar");
    return;
  }
  if (action === "editAtom") {
    showEdit("atom");
    return;
  }
  if (action === "regenAll") {
    openPrompt("all");
    return;
  }
  if (action === "regenPillar") {
    openPrompt("pillar");
    return;
  }
  if (action === "expand") {
    openPrompt("expand");
    return;
  }
  if (action === "saveContext") {
    const ctx = readContext("pillar"),
      c = structuredClone(current!);
    if (
      JSON.stringify(
        c.pillarContexts[selected!] ?? {
          deadline: "",
          currentState: "",
          constraints: "",
        },
      ) !== JSON.stringify(ctx) &&
      c.expansions[selected!] &&
      !c.stale.includes(selected!)
    )
      c.stale.push(selected!);
    c.pillarContexts[selected!] = ctx;
    await saveChart(c);
    renderChart();
    toast("支柱條件已儲存。");
    return;
  }
  if (action === "reviewed") {
    const c = structuredClone(current!);
    c.stale = c.stale.filter((i) => i !== selected);
    await saveChart(c);
    renderChart();
    toast("已確認這些內容仍適用。");
    return;
  }
  if (action === "reminderOn" || action === "reminderOff") {
    button.setAttribute("disabled", "");
    try {
      reminder =
        action === "reminderOn"
          ? await enableReminders(pushKey!, (body) => api("/api/push", { method: "POST", body: JSON.stringify(body) }))
          : await disableReminders((body) => api("/api/push", { method: "DELETE", body: JSON.stringify(body) }));
      renderChart();
      toast(
        reminder === "on"
          ? "已開啟每晚提醒。"
          : reminder === "blocked"
            ? "通知被封鎖了，可在瀏覽器設定中重新允許。"
            : "已關閉這台裝置的提醒。",
      );
    } catch {
      toast("目前無法變更提醒，請稍後再試。");
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "setStatus") {
    const to = button.dataset.status as WishStatus;
    await saveChart(setWishStatus(current!, to));
    renderChart();
    toast(
      {
        active: "已恢復進行，會重新出現在「今天」。",
        paused: "已暫停。累積都保留著，隨時可以恢復。",
        done: "恭喜！這個願望已移入成就館。",
        archived: "已封存。紀錄都保留著。",
      }[to],
    );
    return;
  }
  if (action === "advancePhase" || action === "extendPhase") {
    const c = current!;
    const t = phaseTurn(c, localDate());
    if (!t) return;
    button.setAttribute("disabled", "");
    try {
      const saved = await saveChart(action === "advancePhase" ? advancePhase(c) : extendPhase(c));
      renderChart();
      toast(
        action === "advancePhase"
          ? `已進入${phaseLabel[t.next]}。今天的清單換成這個階段的行動，之前的累積都還在。`
          : "已延長兩週。慢一點沒關係，累積還在。",
      );
      void saved;
    } catch (error) {
      button.removeAttribute("disabled");
      throw error;
    }
    return;
  }
  if (action === "toggleChallenge") {
    const c = current!;
    const on = !c.challengeSince;
    button.setAttribute("disabled", "");
    try {
      await saveChart(setChallenge(c, on, localDate()));
      renderChart();
      toast(on ? "挑戰模式從這週開始。守不住也不會拆掉建築，只是修補要多一次。" : "回到溫和模式，從這週開始。");
    } catch (error) {
      button.removeAttribute("disabled");
      throw error;
    }
    return;
  }
  if (action === "shrinkAction") {
    if (guest()) return showLimit("TRIAL_LIMIT");
    if (!ready) return toast("AI 尚未完成連線，可以先用「重拆整個支柱」複製 Prompt 到外部模型。");
    await askShrink(current!, button.dataset.key!);
    return;
  }
  if (action === "pickShrink") {
    const pick = shrinking?.options[Number(button.dataset.index)];
    const c = charts.find((x) => x.id === shrinking?.chart);
    if (!pick || !c || !shrinking) return;
    button.setAttribute("disabled", "");
    try {
      await saveChart(replaceAtom(c, shrinking.key, pick, localDate()));
      shrinking = null;
      dialog.close();
      renderChart();
      toast(`已換成「${pick.title}」。今天就從這裡開始。`);
    } catch (error) {
      button.removeAttribute("disabled");
      throw error;
    }
    return;
  }
  if (action === "viewPhoto") {
    const url = await photoUrl(button.dataset.chart!, button.dataset.photo!).catch(() => "");
    if (!url) return toast("照片暫時打不開，請稍後再試。");
    show(modal("照片", `<img class="photo-full" src="${url}" alt="打卡照片">`, '<button data-action="close">關閉</button>'));
    return;
  }
  if (action === "noteFor") {
    const key = button.dataset.key!;
    const wish = charts.find((c) => c.id === button.dataset.chart) ?? current;
    const [p, a] = key.split(":").map(Number);
    const atom = wish?.expansions[p]?.[a];
    if (!wish || !atom) return;
    const existing = wish.notes?.[key]?.[localDate()] ?? "";
    const amount = wish.amounts?.[key]?.[localDate()];
    const photo = wish.photos?.[key]?.[localDate()];
    const photoField = guest()
      ? '<p class="note">登入後可以為打卡附上照片。</p>'
      : `<label class="field"><span class="label">照片（選填，會縮小後私密保存，只有你看得到）</span><input id="notePhoto" type="file" accept="image/*"></label>${
          photo
            ? `<div class="note-photo-now">${photoThumb(wish, photo, "今天")}<label><input id="noteDropPhoto" type="checkbox"> 移除今天的照片</label></div>`
            : ""
        }`;
    show(
      modal(
        "記下這次打卡",
        `<p class="note">${escape(atom.title)} · ${localDate()}</p><div class="context-fields"><label class="field"><span class="label">數量（選填）</span><input id="noteAmount" type="number" min="0" max="${AMOUNT_MAX}" step="any" inputmode="decimal" value="${amount?.[0] ?? ""}"></label><label class="field"><span class="label">單位</span><input id="noteUnit" maxlength="8" placeholder="公里、頁、分鐘" value="${escape(amount?.[1] ?? lastUnit(wish, key))}"></label></div><label class="field"><span class="label">做了什麼、感覺如何（選填，最多 ${NOTE_MAX} 字）</span><textarea id="noteText" maxlength="${NOTE_MAX}" rows="4" placeholder="例如：跑了 3 公里，比上週輕鬆">${escape(existing)}</textarea></label>${photoField}`,
        `<button data-action="close">取消</button><button class="primary" data-action="saveNote" data-chart="${wish.id}" data-key="${key}">儲存</button>`,
      ),
    );
    document.querySelector<HTMLInputElement>("#noteAmount")?.focus();
    return;
  }
  if (action === "saveNote") {
    const key = button.dataset.key!;
    const wish = charts.find((c) => c.id === button.dataset.chart) ?? current;
    const [p, a] = key.split(":").map(Number);
    const atom = wish?.expansions[p]?.[a];
    if (!wish || !atom) return;
    const note = ($("#noteText") as HTMLTextAreaElement).value.trim().slice(0, NOTE_MAX);
    const raw = Number.parseFloat(($("#noteAmount") as HTMLInputElement).value);
    const amount = Number.isFinite(raw) ? Math.min(AMOUNT_MAX, Math.max(0, raw)) : 0;
    const unit = ($("#noteUnit") as HTMLInputElement).value.trim().slice(0, 8);
    const picked = document.querySelector<HTMLInputElement>("#notePhoto")?.files?.[0];
    const dropPhoto = !!document.querySelector<HTMLInputElement>("#noteDropPhoto")?.checked;
    button.setAttribute("disabled", "");
    try {
      const photo = picked ? await compressPhoto(picked) : null;
      const saved = await sendCheckins(wish, [{ key, title: atom.title, date: localDate(), on: true, note, amount, unit }]);
      if (photo || dropPhoto) {
        if (offlineOwner) throw Error("目前離線，文字已記下；照片請連線後再附上。");
        await sendPhoto(saved, key, localDate(), photo);
      }
      celebration = [];
      justChecked = null;
      dialog.close();
      if (current) renderChart();
      else renderHome();
      toast(note || amount || picked ? "已記下。" : "已清除今天的紀錄。");
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "checkin") {
    const key = button.dataset.key!;
    const [p, a] = key.split(":").map(Number);
    const wish = charts.find((c) => c.id === button.dataset.chart) ?? current;
    const atom = wish?.expansions[p]?.[a];
    if (!wish || !atom) return;
    button.setAttribute("disabled", "");
    const today = localDate();
    try {
      await sendCheckins(wish, checkinOps(wish, key, atom, today, true));
      justChecked = { chart: wish.id, key, title: atom.title };
      if (current) renderChart();
      else renderHome();
      toast(isHabit(atom) ? `已打卡：${atom.title}` : `已完成：${atom.title}`);
      document.querySelector<HTMLElement>(current ? "#todayTitle" : "#acrossTitle")?.focus?.({ preventScroll: true });
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "toggleDone") {
    if (selected === null || actionIndex === null) return;
    const wasFocused = document.activeElement === button;
    button.setAttribute("disabled", "");
    const key = selected + ":" + actionIndex;
    const atom = current!.expansions[selected][actionIndex];
    const today = localDate();
    const on = isHabit(atom) ? !checkedInToday(current!, key, today) : !current!.doneActions[key];
    try {
      // The detail button toggles today only; older check-ins stay.
      await sendCheckins(current!, [{ key, title: atom.title, date: today, on }]);
      const restoreFocus = wasFocused && button.isConnected &&
        (document.activeElement === button || document.activeElement === document.body);
      renderChart();
      if (restoreFocus)
        document.querySelector<HTMLElement>("#atomDetail [data-action=toggleDone]")
          ?.focus({ preventScroll: true });
    } finally {
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "copyPrompt") {
    syncPrompt();
    try {
      const prompt = promptPreview(pending!.input);
      await navigator.clipboard.writeText(
        `【教練指引】\n${prompt.system}\n\n【任務】\n${prompt.user}`,
      );
      toast("已複製完整 Prompt。");
    } catch {
      toast("無法存取剪貼簿，請直接選取文字複製。");
    }
    return;
  }
  if (action === "runGeneration") {
    await startGeneration();
    return;
  }
  if (
    action === "cancelPrompt" ||
    action === "discardCandidate" ||
    action === "abandonPending"
  ) {
    clearPendingTimer();
    sessionStorage.removeItem("mandala-pending");
    pending = null;
    candidate = null;
    dialog.close();
    return;
  }
  if (action === "checkPending") {
    showPending();
    pollPending();
    return;
  }
  if (action === "retryFull") {
    if (!pending) return;
    clearPendingTimer();
    sessionStorage.removeItem("mandala-pending");
    pending.input.requestId = crypto.randomUUID();
    await startGeneration();
    return;
  }
  if (action === "retryPrompt") {
    clearPendingTimer();
    sessionStorage.removeItem("mandala-pending");
    pending!.input.requestId = crypto.randomUUID();
    candidate = null;
    renderPrompt();
    return;
  }
  if (action === "externalResult") {
    try {
      syncPrompt();
      let text = $<HTMLTextAreaElement>("#externalJson")
        .value.trim()
        .replace(/^```(?:json)?\s*/, "")
        .replace(/\s*```$/, "");
      candidate = normalizeOutput(pending!.input.operation, JSON.parse(text));
      validateOutput(pending!.input.operation, candidate);
      delete pending!.input.full;
      renderCandidate();
    } catch {
      $("#promptError").textContent =
        "結果格式不符。請提供有效 JSON，支柱或原子內容須恰好八項，且包含所需欄位。";
    }
    return;
  }
  if (action === "applyCandidate") {
    button.setAttribute("disabled", "");
    try {
      await adopt();
    } catch (e) {
      $("#candidateError").textContent = (e as Error).message;
      button.removeAttribute("disabled");
    }
    return;
  }
  if (action === "undo") {
    if (!undo || current?.id !== undo.before.id) {
      toast("目前已無法復原這次採用。");
      return;
    }
    const saved = await saveChart(undo.before, undo.afterRevision);
    current = saved;
    undo = null;
    $("#toast").classList.remove("show");
    renderChart();
    toast("已復原採用前的內容。");
    return;
  }
  if (action === "delete") {
    deleting = false;
    show(
      modal(
        "刪除這張曼陀羅表？",
        `<p>${escape(current!.goal)}</p><div class="notice">刪除後會移除這張表的全部內容。建議先下載 JSON 備份。</div>`,
        `<button data-action="close">保留</button><button data-action="downloadChartJson">先備份 JSON</button><button data-action="confirmDelete" class="danger">我要刪除</button>`,
      ),
    );
    return;
  }
  if (action === "confirmDelete") {
    if (!deleting) {
      deleting = true;
      button.textContent = "再次點擊，永久刪除";
      button.classList.add("primary");
      return;
    }
    button.setAttribute("disabled", "");
    await api("/api/charts/" + current!.id + "?revision=" + current!.revision, {
      method: "DELETE",
    });
    charts = charts.filter((c) => c.id !== current!.id);
    dialog.close();
    goHome();
    toast("已刪除這張表。");
    return;
  }
  if (action === "export") {
    openExport();
    return;
  }
  if (action === "worlds") {
    openWorlds();
    return;
  }
  if (action === "watchRaid") {
    openWorlds(true);
    return;
  }
  if (action === "preparePdf") {
    await preparePdf(button);
    return;
  }
  if (action === "downloadChartJson" || action === "backup") {
    show(
      modal(
        "下載可還原的備份",
        `<p>下載 JSON 後，可透過首頁的「匯入備份」繼續編輯。</p>${downloadLink(action === "backup" ? "/api/backup.json" : exportUrl("json"), "下載 JSON 備份 ↓", true)}`,
      ),
    );
    return;
  }
  if (action === "import") {
    importBackup();
    return;
  }
  if (action === "confirmImport") {
    button.setAttribute("disabled", "");
    try {
      const file = $<HTMLInputElement>("#backupFile").files?.[0];
      if (file && file.size > 5_000_000) throw Error("備份檔請小於 5 MB。");
      const text = file
        ? await file.text()
        : $<HTMLTextAreaElement>("#backupJson").value;
      const records = validateImportedCharts(JSON.parse(text));
      let saved = 0,
        skipped = 0;
      for (const c of records) {
        if (charts.some((x) => x.id === c.id)) {
          skipped++;
          continue;
        }
        await saveChart(c, null);
        saved++;
      }
      dialog.close();
      render();
      toast(`已匯入 ${saved} 張，略過 ${skipped} 張相同 ID 的表。`);
    } catch (e) {
      $("#importError").textContent =
        "匯入未完成：" + ((e as Error).message || "請確認 JSON 格式。");
      button.removeAttribute("disabled");
    }
    return;
  }
}
document.addEventListener("click", (e) => {
  const button = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  if (!button || button.hasAttribute("disabled")) return;
  void act(button.dataset.action!, button, e.detail === 0).catch((e) => {
    if (e instanceof AppProblem && (e.code === "GOAL_LIMIT" || e.code === "TRIAL_LIMIT")) {
    showLimit(e.code, e.message);
      return;
    }
    const msg = (e as Error).message || "操作未完成，請稍後重試。";
    toast(msg);
    if (dialog.open) {
      const error = content.querySelector<HTMLElement>(".modal-error");
      if (error) error.textContent = msg;
    }
  });
});
window.addEventListener("resize", positionDetailPanel);
window.addEventListener("scroll", positionDetailPanel, { passive: true });
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || dialog.open) return;
  const panel = document.querySelector(".detail-panel:not([hidden])");
  if (!panel) return;
  event.preventDefault();
  if (panel.id === "atomDetail") closeAtomDetail();
  else closePillarDetail();
});
dialog.addEventListener("cancel", () => {
  if (pending && !sessionStorage.getItem("mandala-pending")) {
    pending = null;
    candidate = null;
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && location.hash) void load();
});
window.addEventListener("hashchange", () => {
  const id = location.hash.slice(1);
  if (id) openChart(id);
  else goHome();
});
readCheckoutDraft();
void load();

// Installed app: keep the shell available offline. Skipped where service workers are unavailable.
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost"))
  addEventListener("load", () => {
    // A new release takes over right after opening: reload once so this page runs the new
    // scripts too. Later on, only suggest it so nothing the person is typing gets lost.
    const updating = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!updating || reloaded) return;
      if (performance.now() < 15_000 && !document.querySelector("dialog[open]")) {
        reloaded = true;
        location.reload();
      } else toast("有新版本，重新整理頁面即可更新。");
    });
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
