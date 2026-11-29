// Prints a new VAPID key pair for daily reminders (Web Push).
// Run it yourself and paste the values into Vercel → Project → Settings → Environment Variables:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (mark as Sensitive), and optionally VAPID_SUBJECT (mailto:you@example.com).
// Usage: node scripts/vapid-keys.mjs
import { generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });
const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
console.log("VAPID_PUBLIC_KEY=" + publicKey.toString("base64url"));
console.log("VAPID_PRIVATE_KEY=" + jwk.d);
