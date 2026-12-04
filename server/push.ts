import type { Client } from "@libsql/client";
import { z } from "zod";
import { json } from "./api.ts";
import { CloudStore } from "./cloud-store.ts";
import { isPushEndpoint, pushKeys, sendPush, type PushKeys, type PushSubscription } from "./webpush.ts";
import { RAID_HOUR, isActiveWish, nightRaid, todayActions, weekStart, type Chart } from "../src/domain.ts";

/**
 * Daily reminders for members. One gentle notification a day at most, only
 * when there is something to do and nothing has been checked in yet; after a
 * week away it drops to once a week, and stops after five weeks.
 */
const MAX_SUBSCRIPTIONS = 5;
const AWAY_DAYS = 7;
const STOP_DAYS = 35;

export type Reminder = { title: string; body: string; url: string };

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

/** What to say today, or null to stay quiet. */
export function reminderFor(all: Chart[], today: string): Reminder | null {
  // Paused, achieved and archived wishes never send reminders.
  const charts = all.filter(isActiveWish);
  const dates = charts.flatMap((c) => Object.values(c.checkins).flat()).filter((d) => d <= today);
  const recent = [...charts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const items = recent.flatMap((c) => todayActions(c, today, 3)).slice(0, 3);
  const last = dates.sort().at(-1);
  const away = last ? daysBetween(last, today) : null;
  // Sunday: the night raid is tonight. Say how much firelight is missing, even after a check-in.
  if (new Date(today + "T00:00:00Z").getUTCDay() === 0 && (away === null || away < AWAY_DAYS)) {
    const short = recent
      .map((c) => ({ c, raid: nightRaid(c, weekStart(today)) }))
      .find((x) => x.raid && x.raid.needed > 0);
    if (short)
      return {
        title: `今晚 ${RAID_HOUR}:00 有夜襲`,
        body:
          `還差 ${short.raid!.needed} 次打卡補滿火光${charts.length > 1 ? `（${short.c.goal.slice(0, 24)}）` : ""}` +
          (items.length ? "\n・" + items[0].atom.title : ""),
        url: "/?app=today",
      };
  }
  if (dates.includes(today)) return null;
  if (!items.length) return null;
  if (away !== null && away >= AWAY_DAYS) {
    if (away >= STOP_DAYS || away % 7 !== 0) return null;
    return {
      title: "累積還在，隨時可以接著來",
      body: `從一件小事重新開始：${items[0].atom.title}`,
      url: "/?app=today",
    };
  }
  return {
    title: `今天的 ${items.length} 件事`,
    body: items.map((i) => "・" + i.atom.title).join("\n"),
    url: "/?app=today",
  };
}

/** The member's calendar date in their own time zone. */
export function dateIn(timeZone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
}

const ready = new WeakMap<Client, Promise<unknown>>();
/** The table is created on first use so no manual migration is needed. */
function ensureTable(db: Client) {
  const known = ready.get(db);
  if (known) return known;
  const created = db
    .execute(`CREATE TABLE IF NOT EXISTS mandala_push (
      endpoint TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      last_sent TEXT,
      created_at INTEGER NOT NULL
    )`)
    .catch((error) => {
      ready.delete(db);
      throw error;
    });
  ready.set(db, created);
  return created;
}

const subscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().max(1000).refine(isPushEndpoint),
    keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/) }),
  }),
  timeZone: z.string().max(64).refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }),
});
const unsubscribeSchema = z.object({ endpoint: z.string().max(1000) });

/** GET/POST/DELETE /api/push for a signed-in member. Returns null for other paths. */
export async function memberPush(request: Request, db: Client, owner: string, env: Record<string, string | undefined>) {
  if (new URL(request.url).pathname !== "/api/push") return null;
  const keys = pushKeys(env);
  if (request.method === "GET") return json({ publicKey: keys?.publicKey ?? null });
  if (!keys) return json({ error: "提醒功能尚未開放。" }, 503);
  await ensureTable(db);
  if (request.method === "POST") {
    const body = subscribeSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return json({ error: "提醒設定格式不符。" }, 400);
    const { endpoint, keys: sub } = body.data.subscription;
    const { rows } = await db.execute({ sql: "SELECT COUNT(*) AS n FROM mandala_push WHERE owner=? AND endpoint<>?", args: [owner, endpoint] });
    if (Number(rows[0].n) >= MAX_SUBSCRIPTIONS)
      return json({ error: `最多 ${MAX_SUBSCRIPTIONS} 台裝置可以開啟提醒，請先在其他裝置關閉。` }, 409);
    await db.execute({
      sql: `INSERT INTO mandala_push (endpoint, owner, p256dh, auth, time_zone, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET owner=excluded.owner, p256dh=excluded.p256dh, auth=excluded.auth, time_zone=excluded.time_zone`,
      args: [endpoint, owner, sub.p256dh, sub.auth, body.data.timeZone, Date.now()],
    });
    return json({ ok: true });
  }
  if (request.method === "DELETE") {
    const body = unsubscribeSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return json({ error: "提醒設定格式不符。" }, 400);
    await db.execute({ sql: "DELETE FROM mandala_push WHERE owner=? AND endpoint=?", args: [owner, body.data.endpoint] });
    return json({ ok: true });
  }
  return json({ error: "不支援這個操作。" }, 405);
}

/** Called by the daily cron. Sends at most one reminder per device per local day. */
export async function sendReminders(db: Client, env: Record<string, string | undefined>, now = new Date(), send?: typeof fetch) {
  const keys: PushKeys | null = pushKeys(env);
  if (!keys) return { sent: 0, skipped: 0, removed: 0 };
  await ensureTable(db);
  const { rows } = await db.execute("SELECT endpoint, owner, p256dh, auth, time_zone, last_sent FROM mandala_push LIMIT 2000");
  const store = new CloudStore(db);
  const byOwner = new Map<string, typeof rows>();
  for (const row of rows) byOwner.set(String(row.owner), [...(byOwner.get(String(row.owner)) ?? []), row]);
  let sent = 0,
    skipped = 0,
    removed = 0;
  for (const [owner, devices] of byOwner) {
    const charts = await store.list(owner);
    for (const row of devices) {
      const today = dateIn(String(row.time_zone), now);
      const reminder = row.last_sent === today ? null : reminderFor(charts, today);
      if (!reminder) {
        skipped++;
        continue;
      }
      const sub: PushSubscription = { endpoint: String(row.endpoint), p256dh: String(row.p256dh), auth: String(row.auth) };
      const result = await sendPush(sub, reminder, keys, send);
      if (result === "gone") {
        removed++;
        await db.execute({ sql: "DELETE FROM mandala_push WHERE endpoint=?", args: [sub.endpoint] });
      } else if (result === "sent") {
        sent++;
        await db.execute({ sql: "UPDATE mandala_push SET last_sent=? WHERE endpoint=?", args: [today, sub.endpoint] });
      } else skipped++;
    }
  }
  return { sent, skipped, removed };
}
