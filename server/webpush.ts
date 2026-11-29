import { createECDH, createHmac, createPrivateKey, createCipheriv, randomBytes, sign } from "node:crypto";

/**
 * Minimal Web Push sender: VAPID authentication (RFC 8292) and aes128gcm
 * payload encryption (RFC 8291), using only node:crypto.
 */
export type PushKeys = { publicKey: string; privateKey: string; subject: string };
export type PushSubscription = { endpoint: string; p256dh: string; auth: string };

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromB64url = (text: string) => Buffer.from(text, "base64url");
const hmac = (key: Uint8Array, ...data: Uint8Array[]) => {
  const h = createHmac("sha256", key);
  for (const d of data) h.update(d);
  return h.digest();
};

/** Push services browsers actually use; anything else is refused so the server never calls arbitrary URLs. */
const pushHosts = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /(^|\.)push\.apple\.com$/,
];
export function isPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && pushHosts.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

/** Reads the VAPID keys from the environment; null when push is not set up. */
export function pushKeys(env: Record<string, string | undefined>): PushKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim() || "mailto:noreply@wishlands.app";
  if (!publicKey || !privateKey) return null;
  if (fromB64url(publicKey).length !== 65 || fromB64url(privateKey).length !== 32) return null;
  return { publicKey, privateKey, subject };
}

function vapidKey(keys: PushKeys) {
  const pub = fromB64url(keys.publicKey);
  return createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)) },
    format: "jwk",
  });
}

export function vapidHeader(endpoint: string, keys: PushKeys, now = Date.now()) {
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(
    Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })),
  );
  const unsigned = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: vapidKey(keys), dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Encrypts one payload for one subscription (single aes128gcm record). */
export function encryptPayload(sub: Pick<PushSubscription, "p256dh" | "auth">, payload: string, salt = randomBytes(16)) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid subscription keys");
  const local = createECDH("prime256v1");
  local.generateKeys();
  const asPublic = local.getPublicKey();
  const shared = local.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(65, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Sends one notification. Returns "gone" when the subscription no longer exists and should be deleted. */
export async function sendPush(
  sub: PushSubscription,
  payload: unknown,
  keys: PushKeys,
  send: typeof fetch = fetch,
): Promise<"sent" | "gone" | "failed"> {
  if (!isPushEndpoint(sub.endpoint)) return "gone";
  try {
    const response = await send(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidHeader(sub.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(12 * 3600),
        Urgency: "normal",
      },
      body: encryptPayload(sub, JSON.stringify(payload)),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404 || response.status === 410) return "gone";
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
