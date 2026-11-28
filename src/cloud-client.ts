import { chartSchema, type Chart } from "./domain.ts";
import type { connectAccount } from "./account-client.ts";

type Account = Awaited<ReturnType<typeof connectAccount>>;
let connection: Promise<Account> | undefined;
const trialKey = "mandala-guest-chart";
/** Before Phase 4 the guest chart lived only as long as the tab. */
const legacyTrialKey = "mandala-tab-trial";

function storage(kind: "localStorage" | "sessionStorage") {
  try {
    return globalThis[kind] ?? null;
  } catch {
    return null;
  }
}

/** The guest chart, kept in this browser until the guest signs up and saves it. */
export function readTrial() {
  try {
    const local = storage("localStorage");
    let value = local?.getItem(trialKey) ?? null;
    if (!value) {
      const legacy = storage("sessionStorage");
      value = legacy?.getItem(legacyTrialKey) ?? null;
      if (value) {
        local?.setItem(trialKey, value);
        legacy?.removeItem(legacyTrialKey);
      }
    }
    return value ? chartSchema.parse(JSON.parse(value)) : null;
  } catch {
    return null;
  }
}

export function storeTrial(chart: Chart | null) {
  const local = storage("localStorage");
  storage("sessionStorage")?.removeItem(legacyTrialKey);
  if (chart) {
    // Private windows may refuse storage; the tab still keeps a copy.
    try {
      local?.setItem(trialKey, JSON.stringify(chart));
    } catch {
      storage("sessionStorage")?.setItem(legacyTrialKey, JSON.stringify(chart));
    }
  } else local?.removeItem(trialKey);
}

export async function accountClient(key: string) {
  if (!connection) {
    const path = "/account.js";
    connection = import(path).then((module) => module.connectAccount(key) as Promise<Account>);
    connection.catch(() => { connection = undefined; });
  }
  return connection;
}

export async function accountHeaders() {
  const clerk = await connection?.catch(() => undefined);
  const token = await clerk?.session?.getToken();
  return token ? { Authorization: "Bearer " + token } : undefined;
}

export async function initWorldAccount() {
  const response = await fetch("/api/config");
  if (!response.ok) return;
  const config = (await response.json()) as { mode?: string; publishableKey?: string };
  if (config.mode === "vercel" && config.publishableKey)
    await accountClient(config.publishableKey);
}
