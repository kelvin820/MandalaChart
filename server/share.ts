import { z } from "zod";
import { GIFT_NAME_MAX, GIFTS_PER_WEEK, MAX_GIFTS, shareSummary, shareTokenPattern, weekStart, type Chart } from "../src/domain.ts";
import type { FileStore } from "./files.ts";
import { json, type Store } from "./api.ts";

/** Public share pages live at /s/<token>; Vercel rewrites them to /api/public/<token>. */
const publicRoute = /^\/(?:s|api\/public)\/([A-Za-z0-9_-]{22})(\/card\.jpg|\/fire)?$/;
/** Gifts one chart accepts per day, from everyone together. */
const GIFTS_PER_DAY = 10;
const ownerRoute = /^\/api\/charts\/([a-f0-9-]{36})\/share(\/card)?$/;
const MAX_CARD = 600_000;

export function isPublicShare(path: string) {
  return publicRoute.test(path);
}

export function newShareToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const cardKey = (token: string) => `shares/${token}.jpg`;

/** Deletes a stopped share's preview image. Best effort: the link is already dead without it. */
export async function dropShareCard(chart: Chart, files?: FileStore) {
  if (!chart.share?.card || !files) return;
  try {
    await files.delete(cardKey(chart.share.token));
  } catch (error) {
    // An orphaned image is unreachable once the token is gone; never fail the request over it.
    console.warn("share card delete failed", (error as Error)?.name ?? "unknown");
  }
}

/** The calendar date shown on a public page; most viewers are in Taiwan. */
function taipeiDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function html(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Short shared cache so stopping a share takes effect within a minute.
      "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=60" : "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function notFound() {
  return html(
    `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>分享已關閉 · 願いの曼陀羅</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/share.css"></head><body><main class="share-page"><p class="share-eyebrow">願いの曼陀羅</p><h1>這個分享連結已關閉</h1><p class="share-note">擁有者可能已停止分享，或連結輸入有誤。</p><a class="share-cta" href="/">建立我自己的願望曼陀羅 ↗</a></main></body></html>`,
    404,
  );
}

/** What anyone with the link sees: goal, pillar names, and progress counts, never plans or personal context. */
const fireMessages: Record<string, string> = {
  sent: "🔥 火光送到了。週日夜裡，它會一起守著這座島。",
  already: "今天已經送過火光了，明天再來。",
  full: "這座島今天收到的火光已經滿了，明天再來。",
};
export function sharePage(chart: Chart, origin: string, now = new Date(), fire = "") {
  const token = chart.share!.token;
  const s = shareSummary(chart, taipeiDate(now));
  const url = `${origin}/s/${token}`;
  const description = `整體進度 ${s.percent}% · 近 7 天打卡 ${s.week} 次${s.streak ? ` · 連續 ${s.streak} 天` : ""}`;
  const image = chart.share!.card ? `${url}/card.jpg?v=${Date.parse(chart.share!.card)}` : "";
  const pillars = s.pillars
    .map((p, i) => {
      const width = p.percent;
      return `<li><div class="share-pillar"><span>0${i + 1}</span><strong>${escapeHtml(p.title)}</strong><em>${p.total ? `${p.percent}%` : "未展開"}</em></div><div class="share-bar"><i style="width:${width}%"></i></div></li>`;
    })
    .join("");
  return html(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#111119">
<title>${escapeHtml(s.goal)} · 願いの曼陀羅</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="願いの曼陀羅 · DayDay Inc.">
<meta property="og:title" content="${escapeHtml(s.goal)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${escapeHtml(image)}">` : '<meta name="twitter:card" content="summary">'}
<link rel="icon" type="image/svg+xml" href="/brand/mandala.svg">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/share.css">
</head>
<body>
<main class="share-page">
  <header class="share-brand"><img src="/brand/dayday-mark.png" width="40" height="40" alt=""><span>願いの曼陀羅</span></header>
  <p class="share-eyebrow">我的願望進度 · ${s.date}</p>
  <h1>${escapeHtml(s.goal)}</h1>
  <dl class="share-stats">
    <div><dt>整體進度</dt><dd>${s.percent}<small>%</small></dd></div>
    <div><dt>近 7 天打卡</dt><dd>${s.week}</dd></div>
    <div><dt>連續打卡</dt><dd>${s.streak}<small> 天</small></dd></div>
  </dl>
  <ol class="share-pillars" role="list">${pillars}</ol>
  <section class="share-fire" aria-labelledby="fireTitle">
    <h2 id="fireTitle">為這座島送一份火光</h2>
    <p>每週最多 ${GIFTS_PER_WEEK} 份夥伴的火光，會算進週日夜裡守島的防守。這週已收到 ${
      (chart.gifts ?? []).filter((g) => g.date >= weekStart(s.date)).length
    } 份。</p>
    ${fireMessages[fire] ? `<p class="share-fire-status" role="status">${fireMessages[fire]}</p>` : ""}
    <form method="post" action="/s/${token}/fire">
      <input name="from" maxlength="${GIFT_NAME_MAX}" placeholder="你的名字（選填）" aria-label="你的名字（選填）" autocomplete="nickname">
      <button type="submit">🔥 送出火光</button>
    </form>
  </section>
  <p class="share-note">這是擁有者公開的進度摘要，只顯示目標、支柱名稱與完成數，不包含行動細節。</p>
  <a class="share-cta" href="/">建立我自己的願望曼陀羅 ↗</a>
  <footer class="share-footer"><img src="/brand/dayday-mark.png" width="24" height="24" alt=""><span>DayDay Inc.</span></footer>
</main>
</body>
</html>`);
}

async function readJpeg(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "image/jpeg") return null;
  if (Number(request.headers.get("Content-Length") || 0) > MAX_CARD) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_CARD || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
    return null;
  return bytes;
}

/** Public routes: anyone with the token may read the summary page and its preview image. */
export async function publicShare(request: Request, store: Store, files?: FileStore) {
  const url = new URL(request.url);
  const match = url.pathname.match(publicRoute)!;
  const token = match[1];
  if (match[2] === "/fire") return sendFire(request, store, token);
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "不支援這個操作。" }, 405);
  if (!shareTokenPattern.test(token)) return notFound();
  const found = await store.byShare(token);
  if (!found || found.chart.share?.token !== token) return notFound();
  if (!match[2]) return sharePage(found.chart, url.origin, new Date(), url.searchParams.get("fire") ?? "");
  const bytes = found.chart.share.card ? await files?.get(cardKey(token)) : null;
  if (!bytes) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(bytes instanceof Uint8Array ? new Uint8Array(bytes).buffer : bytes, {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=300, s-maxage=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function giver(token: string, visitor: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token + ":" + visitor));
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
/**
 * A partner sends firelight from the share page: a plain form post, no account.
 * One per visitor per day, a few per chart per day; the owner's revision is
 * kept so an open editor can still save, and saves keep the gifts.
 */
async function sendFire(request: Request, store: Store, token: string) {
  const url = new URL(request.url);
  if (request.method !== "POST") return json({ error: "不支援這個操作。" }, 405);
  const source = request.headers.get("origin");
  if (!source || new URL(source).host !== url.host) return json({ error: "不允許跨來源操作。" }, 403);
  if (!shareTokenPattern.test(token)) return notFound();
  const found = await store.byShare(token);
  if (!found || found.chart.share?.token !== token) return notFound();
  const form = await request.formData().catch(() => null);
  const from = String(form?.get("from") ?? "").replace(/\s+/g, " ").trim().slice(0, GIFT_NAME_MAX);
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)mandala_fire=([A-Za-z0-9_-]{22})/)?.[1];
  const visitor = cookie ?? newShareToken();
  const by = await giver(token, visitor);
  const today = taipeiDate(new Date());
  const gifts = found.chart.gifts ?? [];
  const todays = gifts.filter((g) => g.date === today);
  let result = "sent";
  if (todays.some((g) => g.by === by)) result = "already";
  else if (todays.length >= GIFTS_PER_DAY) result = "full";
  else {
    const next = { ...found.chart, gifts: [...gifts, { date: today, by, ...(from ? { from } : {}) }].slice(-MAX_GIFTS) };
    if (!(await store.put(found.owner, next, found.chart.revision))) result = "full";
  }
  const headers = new Headers({ Location: `/s/${token}?fire=${result}`, "Cache-Control": "no-store" });
  if (!cookie)
    headers.set("Set-Cookie", `mandala_fire=${visitor}; Path=/s; Max-Age=31536000; HttpOnly; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}`);
  return new Response(null, { status: 303, headers });
}

/** Owner routes: turn sharing on or off, and upload the preview image. Returns null for other paths. */
export async function ownerShare(request: Request, store: Store, owner: string, files?: FileStore) {
  const match = new URL(request.url).pathname.match(ownerRoute);
  if (!match) return null;
  const id = z.uuid().parse(match[1]);
  const chart = await store.get(owner, id);
  if (!chart) return json({ error: "找不到這張表。" }, 404);
  // Share changes keep the revision so an open editor can still save; saves preserve `share`.
  const save = async (next: Chart) =>
    (await store.put(owner, next, chart.revision))
      ? json({ chart: next })
      : json({ error: "內容已在另一個視窗更新。請重新載入後再試。" }, 409);
  if (!match[2]) {
    if (request.method === "POST") {
      if (chart.share) return json({ chart });
      return save({ ...chart, share: { token: newShareToken(), since: new Date().toISOString() } });
    }
    if (request.method === "DELETE") {
      if (!chart.share) return json({ chart });
      const { share: _removed, ...rest } = chart;
      const response = await save(rest);
      if (response.ok) await dropShareCard(chart, files);
      return response;
    }
    return json({ error: "不支援這個操作。" }, 405);
  }
  if (request.method !== "PUT") return json({ error: "不支援這個操作。" }, 405);
  if (!chart.share) return json({ error: "請先建立分享連結。" }, 409);
  if (!files) return json({ error: "圖片儲存服務尚未就緒，分享頁仍可使用。" }, 503);
  const bytes = await readJpeg(request);
  if (!bytes) return json({ error: "預覽圖須為小於 600 KB 的 JPEG。" }, 400);
  await files.put(cardKey(chart.share.token), bytes, "image/jpeg");
  return save({ ...chart, share: { ...chart.share, card: new Date().toISOString() } });
}
