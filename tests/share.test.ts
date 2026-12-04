import { test } from "node:test";
import assert from "node:assert/strict";
import { api } from "../server/api.ts";
import { fixture } from "./support.ts";
import { demoChart } from "../src/demo.ts";
import type { FileStore } from "../server/files.ts";

const origin = "https://test.example";
function req(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return new Request(origin + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: (body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit }),
  });
}
function memoryFiles() {
  const saved = new Map<string, { bytes: Uint8Array; type?: string }>();
  const files: FileStore = {
    async get(key) {
      return saved.get(key)?.bytes ?? null;
    },
    async put(key, bytes, type) {
      saved.set(key, { bytes, type });
    },
    async delete(key) {
      saved.delete(key);
    },
  };
  return { files, saved };
}
async function setup() {
  const store = fixture();
  const chart = { ...demoChart(), goal: "學會<日文> & 旅行", constraints: "只在週末有空", currentState: "初學者" };
  const r = await api(req("/api/charts", "PUT", { chart, expected: null }), {}, store, "owner");
  assert.equal(r.status, 200);
  return { store, chart: ((await r.json()) as any).chart };
}

test("公開分享：建立後任何人可用連結看摘要，不含行動細節與個人條件", async () => {
  const { store, chart } = await setup();
  const created = await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner");
  assert.equal(created.status, 200);
  const shared = ((await created.json()) as any).chart;
  assert.match(shared.share.token, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(shared.revision, chart.revision, "sharing does not bump the revision");
  // Creating again keeps the same link.
  const again = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  assert.equal(again.share.token, shared.share.token);

  // No account needed, and /s/ and /api/public/ both work.
  for (const path of [`/s/${shared.share.token}`, `/api/public/${shared.share.token}`]) {
    const page = await api(req(path), {}, store, null);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("Content-Type")!, /text\/html/);
    assert.match(page.headers.get("X-Robots-Tag")!, /noindex/);
    const html = await page.text();
    assert.ok(html.includes("學會&lt;日文&gt; &amp; 旅行"), "goal is escaped");
    assert.ok(!html.includes("<日文>"));
    assert.ok(html.includes(chart.subGoals[0].title));
    assert.ok(html.includes('property="og:title"'));
    for (const secret of ["只在週末有空", "初學者", chart.expansions[0][0].title, chart.expansions[0][0].detail])
      assert.ok(!html.includes(secret), `does not leak: ${secret}`);
  }
});

test("公開分享：一般儲存與匯入不能設定或移除分享代碼", async () => {
  const { store, chart } = await setup();
  const shared = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  // An edit from an editor without the share field keeps sharing on.
  const { share: _s, ...edited } = { ...shared, goal: "新的目標" };
  const saved = ((await (await api(req("/api/charts", "PUT", { chart: edited, expected: shared.revision }), {}, store, "owner")).json()) as any).chart;
  assert.equal(saved.share.token, shared.share.token);
  // A forged token on a new chart is ignored.
  const forged = { ...demoChart(), share: { token: "A".repeat(22), since: new Date().toISOString() } };
  const imported = ((await (await api(req("/api/charts", "PUT", { chart: forged, expected: null }), {}, store, "owner")).json()) as any).chart;
  assert.equal(imported.share, undefined);
  assert.equal((await api(req(`/s/${"A".repeat(22)}`), {}, store, null)).status, 404);
});

test("公開分享：停止後舊連結失效；其他使用者不能操作別人的表", async () => {
  const { store, chart } = await setup();
  assert.equal((await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "intruder")).status, 404);
  const shared = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  assert.equal((await api(req(`/api/charts/${chart.id}/share`, "DELETE"), {}, store, "intruder")).status, 404);
  const stopped = await api(req(`/api/charts/${chart.id}/share`, "DELETE"), {}, store, "owner");
  assert.equal(((await stopped.json()) as any).chart.share, undefined);
  const page = await api(req(`/s/${shared.share.token}`), {}, store, null);
  assert.equal(page.status, 404);
  assert.match(await page.text(), /分享連結已關閉/);
  // Sharing again issues a new token.
  const renewed = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  assert.notEqual(renewed.share.token, shared.share.token);
});

test("公開分享預覽圖：只收 JPEG，上傳後出現在 og:image 並可公開讀取", async () => {
  const { store, chart } = await setup();
  const { files, saved } = memoryFiles();
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const upload = (owner: string, body: Uint8Array, type = "image/jpeg") =>
    api(req(`/api/charts/${chart.id}/share/card`, "PUT", body, { "Content-Type": type }), {}, store, owner, undefined, files);
  assert.equal((await upload("owner", jpeg)).status, 409, "needs a share first");
  const shared = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  const token = shared.share.token;
  assert.equal((await api(req(`/s/${token}/card.jpg`), {}, store, null, undefined, files)).status, 404);
  assert.equal((await upload("owner", new Uint8Array([1, 2, 3, 4]))).status, 400, "not a JPEG");
  assert.equal((await upload("owner", jpeg, "image/png")).status, 400);
  assert.equal((await upload("owner", new Uint8Array(600_001).fill(0xff))).status, 400, "too large");
  const ok = await upload("owner", jpeg);
  assert.equal(ok.status, 200);
  assert.ok(((await ok.json()) as any).chart.share.card);
  assert.equal(saved.get(`shares/${token}.jpg`)?.type, "image/jpeg");
  const image = await api(req(`/s/${token}/card.jpg`), {}, store, null, undefined, files);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), jpeg);
  const html = await (await api(req(`/s/${token}`), {}, store, null, undefined, files)).text();
  assert.match(html, new RegExp(`property="og:image" content="${origin}/s/${token}/card\\.jpg\\?v=\\d+"`));
  assert.match(html, /summary_large_image/);
});

test("公開分享預覽圖：停止分享或刪除表格時一併刪除，刪除失敗也不影響停止分享", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const share = async (store: ReturnType<typeof fixture>, id: string, files: FileStore) => {
    const token = ((await (await api(req(`/api/charts/${id}/share`, "POST"), {}, store, "owner")).json()) as any).chart.share.token;
    const up = await api(req(`/api/charts/${id}/share/card`, "PUT", jpeg, { "Content-Type": "image/jpeg" }), {}, store, "owner", undefined, files);
    assert.equal(up.status, 200);
    return token as string;
  };

  // Stopping the share removes the image.
  const { store, chart } = await setup();
  const { files, saved } = memoryFiles();
  const token = await share(store, chart.id, files);
  assert.ok(saved.has(`shares/${token}.jpg`));
  const stopped = await api(req(`/api/charts/${chart.id}/share`, "DELETE"), {}, store, "owner", undefined, files);
  assert.equal(stopped.status, 200);
  assert.ok(!saved.has(`shares/${token}.jpg`));

  // Deleting a shared chart removes the image too.
  const again = await share(store, chart.id, files);
  const current = ((await (await api(req(`/api/charts/${chart.id}`), {}, store, "owner")).json()) as any).chart;
  const gone = await api(req(`/api/charts/${chart.id}?revision=${current.revision}`, "DELETE"), {}, store, "owner", undefined, files);
  assert.equal(gone.status, 200);
  assert.ok(!saved.has(`shares/${again}.jpg`));

  // A storage failure does not block stopping the share.
  const other = await setup();
  const broken = memoryFiles();
  const t = await share(other.store, other.chart.id, broken.files);
  broken.files.delete = async () => {
    throw Error("blob down");
  };
  const res = await api(req(`/api/charts/${other.chart.id}/share`, "DELETE"), {}, other.store, "owner", undefined, broken.files);
  assert.equal(res.status, 200);
  assert.equal((await api(req(`/s/${t}`), {}, other.store, null)).status, 404);
});

test("公開分享：代碼格式不符或不支援的方法不會查詢資料", async () => {
  const { store } = await setup();
  assert.equal((await api(req("/s/short"), {}, store, null)).status, 401, "not a share route, so it needs sign-in");
  assert.equal((await api(req(`/s/${"B".repeat(22)}`, "POST"), {}, store, null)).status, 405);
});

test("夥伴火光：分享頁送出，每人每天一次，只接受同源表單，存檔不會蓋掉", async () => {
  const { store, chart } = await setup();
  const shared = ((await (await api(req(`/api/charts/${chart.id}/share`, "POST"), {}, store, "owner")).json()) as any).chart;
  const token = shared.share.token;
  const fire = (headers: Record<string, string>, name = "小美") =>
    api(
      new Request(`${origin}/s/${token}/fire`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams({ from: name }).toString(),
      }),
      {},
      store,
      null,
    );
  assert.equal((await fire({})).status, 403, "no origin");
  assert.equal((await fire({ Origin: "https://evil.example" })).status, 403);
  const first = await fire({ Origin: origin });
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("Location"), `/s/${token}?fire=sent`);
  const cookie = first.headers.get("Set-Cookie")!.split(";")[0];
  const again = await fire({ Origin: origin, Cookie: cookie });
  assert.equal(again.headers.get("Location"), `/s/${token}?fire=already`);
  const owned = ((await (await api(req(`/api/charts/${chart.id}`), {}, store, "owner")).json()) as any).chart;
  assert.equal(owned.gifts.length, 1);
  assert.equal(owned.gifts[0].from, "小美");
  assert.equal(owned.revision, shared.revision, "a gift keeps the revision so open editors can save");
  // The owner's next save keeps the gift, even from a copy without it.
  const saved = await api(req("/api/charts", "PUT", { chart: { ...owned, gifts: [] }, expected: owned.revision }), {}, store, "owner");
  assert.equal(((await saved.json()) as any).chart.gifts.length, 1);
  const page = await (await api(req(`/s/${token}?fire=sent`), {}, store, null)).text();
  assert.match(page, /火光送到了/);
  assert.match(page, /這週已收到 1 份/);
});
