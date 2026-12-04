import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../server/api.ts";
import { fixture } from "./support.ts";
import { demoChart } from "../src/demo.ts";
import { chartSchema, keptPhotos, photosBetween, setPhoto } from "../src/domain.ts";
import type { FileStore } from "../server/files.ts";

const origin = "https://test.example";
const today = new Date().toISOString().slice(0, 10);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function req(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(origin + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: (body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit }),
  });
}
function memoryFiles() {
  const saved = new Map<string, Uint8Array>();
  const files: FileStore = {
    async get(key) {
      return saved.get(key) ?? null;
    },
    async put(key, bytes) {
      saved.set(key, bytes);
    },
    async delete(key) {
      saved.delete(key);
    },
  };
  return { files, saved };
}
async function setup() {
  const store = fixture();
  const { files, saved } = memoryFiles();
  const r = await api(req("/api/charts", "PUT", { chart: demoChart(), expected: null }), {}, store, "owner", undefined, files);
  const chart = ((await r.json()) as any).chart;
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}, owner = "owner") =>
    api(req(path, method, body, headers), {}, store, owner, undefined, files);
  const upload = (owner = "owner", body: Uint8Array = jpeg, type = "image/jpeg") =>
    call(`/api/charts/${chart.id}/photos/0-0/${today}`, "PUT", body, { "Content-Type": type }, owner);
  return { store, files, saved, chart, call, upload };
}

test("打卡照片：只收小於 800 KB 的 JPEG，只有擁有者讀得到，換照片會刪掉舊檔", async () => {
  const { chart, saved, call, upload } = await setup();
  assert.equal((await upload("owner", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).status, 400, "not a JPEG");
  assert.equal((await upload("owner", jpeg, "image/png")).status, 400);
  const big = new Uint8Array(800_001);
  big.set(jpeg);
  assert.equal((await upload("owner", big)).status, 400, "too large");
  assert.equal((await upload("someone-else")).status, 409, "another account's chart is not found");
  assert.equal(saved.size, 0, "nothing stored for rejected uploads");

  const first = ((await (await upload()).json()) as any).chart;
  const id = first.photos["0:0"][today];
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(first.revision, chart.revision + 1);
  assert.equal(saved.size, 1);
  assert.ok([...saved.keys()][0].startsWith("photos/owner/" + chart.id + "/"));

  const got = await call(`/api/charts/${chart.id}/photos/${id}.jpg`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("Content-Type"), "image/jpeg");
  assert.match(got.headers.get("Cache-Control")!, /^private/);
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), jpeg);
  assert.equal((await call(`/api/charts/${chart.id}/photos/${id}.jpg`, "GET", undefined, {}, "intruder")).status, 404);

  const second = ((await (await upload()).json()) as any).chart;
  assert.notEqual(second.photos["0:0"][today], id);
  assert.equal(saved.size, 1, "the replaced photo is deleted");
  assert.equal((await call(`/api/charts/${chart.id}/photos/${id}.jpg`)).status, 404);

  const removed = ((await (await call(`/api/charts/${chart.id}/photos/0-0/${today}`, "DELETE")).json()) as any).chart;
  assert.deepEqual(removed.photos, {});
  assert.equal(saved.size, 0);
});

test("打卡照片：存檔不能偽造照片，取消打卡、換掉行動、刪除整張表都會清掉檔案", async () => {
  const { chart, saved, call, upload } = await setup();
  const withPhoto = ((await (await upload()).json()) as any).chart;
  const id = withPhoto.photos["0:0"][today];

  // A save cannot add photos, and keeps the existing ones.
  const forged = { ...withPhoto, photos: { ...withPhoto.photos, "1:0": { [today]: "A".repeat(22) } } };
  const kept = ((await (await call("/api/charts", "PUT", { chart: forged, expected: withPhoto.revision })).json()) as any).chart;
  assert.deepEqual(kept.photos, { "0:0": { [today]: id } });

  // Undoing the check-in removes the photo and its file.
  const title = chart.expansions[0][0].title;
  await call(`/api/charts/${chart.id}/checkins`, "POST", { ops: [{ key: "0:0", title, date: today, on: true }] });
  const undone = ((await (await call(`/api/charts/${chart.id}/checkins`, "POST", { ops: [{ key: "0:0", title, date: today, on: false }] })).json()) as any).chart;
  assert.equal(undone.photos["0:0"], undefined);
  assert.equal(saved.size, 0);

  // Renaming the action drops its photo.
  let c = ((await (await upload()).json()) as any).chart;
  c.expansions[0][0] = { ...c.expansions[0][0], title: c.expansions[0][0].title + "（改）" };
  c = ((await (await call("/api/charts", "PUT", { chart: c, expected: c.revision })).json()) as any).chart;
  assert.deepEqual(c.photos, {});
  assert.equal(saved.size, 0);

  // Deleting the chart removes its photos.
  c = ((await (await call(`/api/charts/${chart.id}/photos/0-1/${today}`, "PUT", jpeg, { "Content-Type": "image/jpeg" })).json()) as any).chart;
  assert.equal(saved.size, 1);
  assert.equal((await call(`/api/charts/${chart.id}?revision=${c.revision}`, "DELETE")).status, 200);
  assert.equal(saved.size, 0);
});

test("照片的領域函式：設定與移除、週報範圍、保留未改名行動的照片", () => {
  const c = chartSchema.parse(demoChart());
  const a = setPhoto(setPhoto(c, "0:0", "2026-11-24", "B".repeat(22)), "1:0", "2026-11-30", "C".repeat(22));
  assert.deepEqual(photosBetween(a, "2026-11-23", "2026-11-29").map((p) => p.id), ["B".repeat(22)]);
  assert.deepEqual(setPhoto(a, "0:0", "2026-11-24", null).photos, { "1:0": { "2026-11-30": "C".repeat(22) } });
  const renamed = structuredClone(a);
  renamed.expansions[1][0].title += "!";
  assert.deepEqual(Object.keys(keptPhotos(a, renamed)), ["0:0"]);
});
