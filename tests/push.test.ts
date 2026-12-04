import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createClient } from "@libsql/client";
import { encryptPayload, isPushEndpoint, pushKeys, vapidHeader } from "../server/webpush.ts";
import { dateIn, memberPush, reminderFor, sendReminders } from "../server/push.ts";
import { CloudStore } from "../server/cloud-store.ts";
import { demoChart } from "../src/demo.ts";
import { setCheckin } from "../src/domain.ts";

const hmac = (key: Buffer, ...data: Buffer[]) => {
  const h = createHmac("sha256", key);
  for (const d of data) h.update(d);
  return h.digest();
};
function vapidPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
  return { env: { VAPID_PUBLIC_KEY: pub.toString("base64url"), VAPID_PRIVATE_KEY: jwk.d!, VAPID_SUBJECT: "mailto:test@example.com" }, publicKey };
}
/** A browser's side of a subscription, able to decrypt what the server sends. */
function browser() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
    decrypt(body: Buffer) {
      const salt = body.subarray(0, 16);
      const idlen = body.readUInt8(20);
      const asPublic = body.subarray(21, 21 + idlen);
      const shared = ecdh.computeSecret(asPublic);
      const ikm = hmac(hmac(auth, shared), Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1]));
      const prk = hmac(salt, ikm);
      const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])).subarray(0, 16);
      const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])).subarray(0, 12);
      const data = body.subarray(21 + idlen);
      const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
      decipher.setAuthTag(data.subarray(-16));
      const plain = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
      assert.equal(plain.at(-1), 2, "last record delimiter");
      return plain.subarray(0, -1).toString();
    },
  };
}

test("推播加密：瀏覽器能用自己的金鑰解開；VAPID 簽章可被推播服務驗證", () => {
  const { env, publicKey } = vapidPair();
  const keys = pushKeys(env)!;
  const device = browser();
  const body = encryptPayload(device, JSON.stringify({ title: "今天的 3 件事" }));
  assert.deepEqual(JSON.parse(device.decrypt(body)), { title: "今天的 3 件事" });

  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const header = vapidHeader(endpoint, keys, Date.UTC(2026, 10, 29));
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
  assert.equal(k, env.VAPID_PUBLIC_KEY);
  const [h, c, s] = jwt.split(".");
  const claims = JSON.parse(Buffer.from(c, "base64url").toString());
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.sub, "mailto:test@example.com");
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));

  assert.equal(pushKeys({}), null);
  assert.equal(pushKeys({ VAPID_PUBLIC_KEY: "short", VAPID_PRIVATE_KEY: "short" }), null);
  assert.equal(isPushEndpoint("https://web.push.apple.com/abc"), true);
  assert.equal(isPushEndpoint("https://evil.example/fcm.googleapis.com"), false);
  assert.equal(isPushEndpoint("http://fcm.googleapis.com/x"), false);
  assert.equal(isPushEndpoint("https://fcm.googleapis.com:8443/x"), false);
});

test("提醒內容：今天已打卡就不打擾；一週沒來改成每週一次；五週後停止", () => {
  const today = "2026-11-27"; // a Friday; Sundays talk about the night raid
  let c = demoChart();
  const reminder = reminderFor([c], today)!;
  assert.match(reminder.title, /今天的 \d 件事/);
  assert.equal(reminder.url, "/?app=today");
  assert.equal(reminderFor([setCheckin(c, "0:0", today, true)], today), null);
  c = setCheckin(c, "0:0", "2026-11-26", true);
  assert.match(reminderFor([c], today)!.title, /今天的/);
  const away = (days: number) => {
    const d = new Date(Date.UTC(2026, 10, 27 - days)).toISOString().slice(0, 10);
    return reminderFor([setCheckin(demoChart(), "0:0", d, true)], today);
  };
  assert.match(away(7)!.title, /累積還在/);
  assert.equal(away(8), null);
  assert.match(away(14)!.title, /累積還在/);
  assert.equal(away(35), null);
  assert.equal(dateIn("Asia/Taipei", new Date("2026-11-29T17:00:00Z")), "2026-11-30");
  assert.equal(dateIn("Not/AZone", new Date("2026-11-29T01:00:00Z")), "2026-11-29");
});

test("週日提醒：今晚有夜襲，還差幾次打卡補滿火光；火光已足就照平常", () => {
  const sunday = "2026-11-29";
  const c = { ...demoChart(), createdAt: "2026-11-20T00:00:00.000Z" };
  const raid = reminderFor([c], sunday)!;
  assert.match(raid.title, /今晚 21:00 有夜襲/);
  assert.match(raid.body, /還差 3 次打卡補滿火光/);
  let lit = setCheckin(c, "0:0", "2026-11-24", true);
  lit = setCheckin(lit, "1:0", "2026-11-26", true);
  assert.equal(reminderFor([setCheckin(lit, "2:0", sunday, true)], sunday), null, "enough firelight and checked in today: quiet");
  assert.match(reminderFor([setCheckin(lit, "2:0", sunday, false)], sunday)!.body, /還差 1 次/);
});

test("提醒訂閱與每日發送：只收已知推播服務，一天一則，失效的訂閱會移除", async (t) => {
  const db = createClient({ url: ":memory:" });
  t.after(() => db.close());
  for (const path of ["drizzle/0000_mandala.sql", "drizzle/vercel.sql"])
    await db.executeMultiple(await readFile(path, "utf8"));
  const { env } = vapidPair();
  const origin = "https://wishlands.vercel.app";
  const call = (method: string, body?: unknown, owner = "member", e: Record<string, string | undefined> = env) =>
    memberPush(new Request(origin + "/api/push", { method, ...(body ? { body: JSON.stringify(body) } : {}) }), db, owner, e);

  assert.deepEqual(await (await call("GET", undefined, "member", {}))!.json(), { publicKey: null });
  assert.equal((await call("GET"))!.status, 200);
  assert.equal(await memberPush(new Request(origin + "/api/charts"), db, "member", env), null);
  const phone = browser();
  const subscription = (endpoint: string) => ({ subscription: { endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } }, timeZone: "Asia/Taipei" });
  assert.equal((await call("POST", subscription("https://attacker.example/push")))!.status, 400);
  assert.equal((await call("POST", { ...subscription("https://fcm.googleapis.com/fcm/send/1"), timeZone: "Nope/Zone" }))!.status, 400);
  assert.equal((await call("POST", subscription("https://fcm.googleapis.com/fcm/send/1")))!.status, 200);
  assert.equal((await call("POST", subscription("https://web.push.apple.com/gone")))!.status, 200);

  await new CloudStore(db).put("member", demoChart(), null);
  const delivered: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/gone")) return new Response(null, { status: 410 });
    delivered.push({ url, body: phone.decrypt(Buffer.from(init.body as Uint8Array)) });
    return new Response(null, { status: 201 });
  }) as typeof fetch;
  const now = new Date("2026-11-29T12:00:00Z");
  assert.deepEqual(await sendReminders(db, env, now, fakeFetch), { sent: 1, skipped: 0, removed: 1 });
  assert.match(JSON.parse(delivered[0].body).title, /今天的/);
  // Second run on the same local day stays quiet.
  assert.deepEqual(await sendReminders(db, env, now, fakeFetch), { sent: 0, skipped: 1, removed: 0 });
  // Turning it off on this device removes it; nobody else can remove it.
  await call("DELETE", { endpoint: "https://fcm.googleapis.com/fcm/send/1" }, "intruder");
  assert.equal((await db.execute("SELECT COUNT(*) AS n FROM mandala_push")).rows[0].n, 1);
  await call("DELETE", { endpoint: "https://fcm.googleapis.com/fcm/send/1" });
  assert.equal((await db.execute("SELECT COUNT(*) AS n FROM mandala_push")).rows[0].n, 0);
});
