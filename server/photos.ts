import { z } from "zod";
import { setPhoto, type Chart } from "../src/domain.ts";
import type { FileStore } from "./files.ts";
import { json, type Store } from "./api.ts";
import { newShareToken } from "./share.ts";

/**
 * Check-in photos live in the private file store (Vercel Blob in the cloud,
 * work/exports locally); the chart only keeps their ids.
 *   PUT    /api/charts/:id/photos/:pillar-:action/:date   JPEG body, replaces that day's photo
 *   DELETE /api/charts/:id/photos/:pillar-:action/:date
 *   GET    /api/charts/:id/photos/:photoId.jpg            owner only
 */
const dayRoute = /^\/api\/charts\/([a-f0-9-]{36})\/photos\/([0-7])-([0-7])\/(\d{4}-\d{2}-\d{2})$/;
const fileRoute = /^\/api\/charts\/([a-f0-9-]{36})\/photos\/([A-Za-z0-9_-]{22})\.jpg$/;
export const MAX_PHOTO = 800_000;

export const photoKey = (owner: string, chartId: string, photo: string) =>
  `photos/${encodeURIComponent(owner)}/${chartId}/${photo}.jpg`;

/** Every photo id a chart refers to. */
export function photoIds(c: Pick<Chart, "photos">) {
  return Object.values(c.photos ?? {}).flatMap((days) => Object.values(days));
}
/** Deletes stored photos the chart no longer refers to. Best effort: a leftover file is harmless. */
export async function dropPhotos(owner: string, before: Chart, after: Chart | null, files?: FileStore) {
  if (!files) return;
  const kept = new Set(after ? photoIds(after) : []);
  for (const id of photoIds(before))
    if (!kept.has(id)) await files.delete(photoKey(owner, before.id, id)).catch(() => {});
}

async function readPhoto(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "image/jpeg") return null;
  if (Number(request.headers.get("Content-Length") || 0) > MAX_PHOTO) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
    return null;
  return bytes;
}

/** Returns null for paths that are not photo routes. */
export async function ownerPhotos(request: Request, store: Store, owner: string, files?: FileStore) {
  const path = new URL(request.url).pathname;
  const file = path.match(fileRoute);
  if (file) {
    if (request.method !== "GET") return json({ error: "不支援這個操作。" }, 405);
    const chart = await store.get(owner, z.uuid().parse(file[1]));
    if (!chart || !photoIds(chart).includes(file[2])) return json({ error: "找不到這張照片。" }, 404);
    const bytes = await files?.get(photoKey(owner, chart.id, file[2]));
    if (!bytes) return json({ error: "找不到這張照片。" }, 404);
    return new Response(bytes instanceof Uint8Array ? new Uint8Array(bytes).buffer : bytes, {
      headers: {
        "Content-Type": "image/jpeg",
        // Ids are never reused, so the browser may keep it; never shared caches.
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const day = path.match(dayRoute);
  if (!day) return null;
  if (request.method !== "PUT" && request.method !== "DELETE") return json({ error: "不支援這個操作。" }, 405);
  if (!files) return json({ error: "照片儲存服務尚未就緒。" }, 503);
  const id = z.uuid().parse(day[1]);
  const key = `${day[2]}:${day[3]}`;
  const date = day[4];
  const bytes = request.method === "PUT" ? await readPhoto(request) : null;
  if (request.method === "PUT" && !bytes) return json({ error: "照片須為小於 800 KB 的 JPEG。" }, 400);
  const photo = bytes ? newShareToken() : null;
  if (bytes && photo) await files.put(photoKey(owner, id, photo), bytes, "image/jpeg");
  // Retry when another device saved in between.
  for (let attempt = 0; attempt < 3; attempt++) {
    const chart = await store.get(owner, id);
    if (!chart) break;
    const [p, j] = key.split(":");
    if (!chart.expansions[p]?.[+j]) break;
    const next = { ...setPhoto(chart, key, date, photo), revision: chart.revision + 1, updatedAt: new Date().toISOString() };
    if (await store.put(owner, next, chart.revision)) {
      await dropPhotos(owner, chart, next, files);
      return json({ chart: next });
    }
  }
  if (photo) await files.delete(photoKey(owner, id, photo)).catch(() => {});
  return json({ error: "找不到這項行動，或內容剛被更新，請重新載入。" }, 409);
}

