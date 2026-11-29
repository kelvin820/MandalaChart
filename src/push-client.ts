/**
 * Daily reminder switch for members. The browser subscribes with the
 * server's public VAPID key; the server keeps the subscription and sends at
 * most one reminder a day.
 */
export type ReminderState = "on" | "off" | "blocked" | "install" | "unsupported";

function standalone() {
  return matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}
function ios() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

async function registration() {
  if (!("serviceWorker" in navigator) || !("PushManager" in globalThis)) return null;
  return (await navigator.serviceWorker.getRegistration("/")) ?? null;
}

export async function reminderState(): Promise<ReminderState> {
  if (!("Notification" in globalThis) || !("serviceWorker" in navigator)) return ios() && !standalone() ? "install" : "unsupported";
  // iPhone and iPad only allow web notifications from an app added to the home screen.
  if (ios() && !standalone()) return "install";
  if (!("PushManager" in globalThis)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

function keyBytes(base64url: string) {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4));
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

/** Asks for permission, subscribes and hands the subscription to the server. */
export async function enableReminders(publicKey: string, save: (body: unknown) => Promise<unknown>): Promise<ReminderState> {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "blocked";
  if (permission !== "granted") return "off";
  const reg = (await registration()) ?? (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an older key cannot receive our messages.
  const current = sub?.options.applicationServerKey;
  if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...keyBytes(publicKey)))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const json = sub.toJSON();
  await save({
    subscription: { endpoint: json.endpoint, keys: json.keys },
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Taipei",
  });
  return "on";
}

export async function disableReminders(remove: (body: unknown) => Promise<unknown>): Promise<ReminderState> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await remove({ endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe();
  }
  return "off";
}
