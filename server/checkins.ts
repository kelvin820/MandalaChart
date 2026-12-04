import { z } from "zod";
import { applyCheckins, checkinOpSchema, localDate } from "../src/domain.ts";
import { json, type Store } from "./api.ts";
import type { FileStore } from "./files.ts";
import { dropPhotos } from "./photos.ts";

const route = /^\/api\/charts\/([a-f0-9-]+)\/checkins$/;
const body = z.object({ ops: z.array(checkinOpSchema).min(1).max(200) });
/** How far back an offline phone may still sync, and how far ahead a time zone may be. */
const PAST_DAYS = 400;

function shift(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * POST /api/charts/:id/checkins merges single check-ins into the stored chart,
 * so a phone and a computer checking in at the same time never overwrite each other.
 * Returns null for other paths.
 */
export async function ownerCheckins(request: Request, store: Store, owner: string, read: () => Promise<unknown>, files?: FileStore) {
  const match = new URL(request.url).pathname.match(route);
  if (!match) return null;
  if (request.method !== "POST") return json({ error: "不支援這個操作。" }, 405);
  const id = z.uuid().parse(match[1]);
  const { ops } = body.parse(await read());
  const today = localDate(new Date());
  const earliest = shift(today, -PAST_DAYS),
    latest = shift(today, 1);
  if (ops.some((op) => op.date < earliest || op.date > latest))
    return json({ error: "打卡日期超出可同步的範圍。" }, 400);
  // Retry when another device saved in between; the ops are safe to replay.
  for (let attempt = 0; attempt < 3; attempt++) {
    const chart = await store.get(owner, id);
    if (!chart) return json({ error: "找不到這張表。" }, 404);
    const result = applyCheckins(chart, ops);
    if (!result.applied) return json({ chart, applied: 0, skipped: result.skipped });
    const next = { ...result.chart, revision: chart.revision + 1, updatedAt: new Date().toISOString() };
    if (await store.put(owner, next, chart.revision)) {
      await dropPhotos(owner, chart, next, files);
      return json({ chart: next, applied: result.applied, skipped: result.skipped });
    }
  }
  return json({ error: "同時有其他裝置在更新，請稍後再試。" }, 409);
}
