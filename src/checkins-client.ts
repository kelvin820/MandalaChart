import { applyCheckins, chartSchema, checkinOpSchema, type Chart, type CheckinOp } from "./domain.ts";
import { z } from "zod";

/**
 * Offline support for members. Check-ins made without a connection wait in a
 * queue on this device and are sent when the connection returns; the server
 * merges them, so replaying is safe. The last chart list is kept so the app
 * still opens offline.
 */
const queueKey = "mandala-checkin-queue";
const snapshotKey = "mandala-offline-charts";
const queueSchema = z.array(z.object({ owner: z.string(), chartId: z.string(), ops: z.array(checkinOpSchema) }));
type Queue = z.infer<typeof queueSchema>;

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
function read<T>(key: string, parse: (v: unknown) => T, fallback: T): T {
  try {
    const raw = storage()?.getItem(key);
    return raw ? parse(JSON.parse(raw)) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) storage()?.removeItem(key);
    else storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be full or blocked; the app still works online.
  }
}

/** True for errors that mean "no connection" rather than "the server said no". */
export function isNetworkError(error: unknown) {
  return error instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);
}

const readQueue = () => read<Queue>(queueKey, (v) => queueSchema.parse(v), []);
export function enqueue(owner: string, chartId: string, ops: CheckinOp[]) {
  const queue = readQueue();
  const entry = queue.find((q) => q.owner === owner && q.chartId === chartId);
  if (entry) entry.ops.push(...ops);
  else queue.push({ owner, chartId, ops });
  write(queueKey, queue);
}
export function pendingCount(owner: string) {
  return readQueue()
    .filter((q) => q.owner === owner)
    .reduce((n, q) => n + q.ops.length, 0);
}
/** The chart as this device sees it: the stored copy plus check-ins still waiting to sync. */
export function withPending(owner: string, chart: Chart) {
  const ops = readQueue().find((q) => q.owner === owner && q.chartId === chart.id)?.ops;
  return ops?.length ? applyCheckins(chart, ops).chart : chart;
}
/**
 * Sends queued check-ins. Charts the server rejects (deleted, invalid) are
 * dropped from the queue; on a network error the rest stays for next time.
 */
export async function flush(owner: string, post: (chartId: string, ops: CheckinOp[]) => Promise<Chart | null>) {
  const synced: Chart[] = [];
  for (const entry of readQueue().filter((q) => q.owner === owner)) {
    let result: Chart | null;
    try {
      result = await post(entry.chartId, entry.ops);
    } catch (error) {
      if (isNetworkError(error)) break;
      result = null;
    }
    write(
      queueKey,
      readQueue().filter((q) => !(q.owner === owner && q.chartId === entry.chartId)),
    );
    if (result) synced.push(result);
  }
  return synced;
}

const snapshotSchema = z.object({ owner: z.string(), savedAt: z.string(), charts: z.array(chartSchema) });
export function saveSnapshot(owner: string, charts: Chart[]) {
  write(snapshotKey, { owner, savedAt: new Date().toISOString(), charts });
}
export function readSnapshot() {
  return read(snapshotKey, (v) => snapshotSchema.parse(v), null);
}
/** Called on sign-out or account switch so the next person on this device sees nothing. */
export function clearOffline() {
  write(snapshotKey, null);
  write(queueKey, null);
}
