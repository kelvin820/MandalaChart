// Renders the app icon (public/brand/mandala.svg) into the PNG sizes phones need,
// using a locally installed Chromium browser in headless mode.
// Usage: node scripts/icons.mjs [path-to-browser]
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const browser =
  process.argv[2] ??
  [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].find(existsSync);
if (!browser) throw new Error("No Chromium-based browser found; pass its path as an argument.");

const svg = await readFile("public/brand/mandala.svg", "utf8");
const frame = '<rect width="64" height="64" rx="15" fill="url(#midnight)"/>';
if (!svg.includes(frame)) throw new Error("mandala.svg changed; update the full-bleed variant.");
// Full-bleed variant for maskable and Apple icons: the platform applies its own corner mask,
// so the background fills the square and the artwork sits inside the safe zone.
const bleed = svg
  .replace(frame, '<rect width="64" height="64" fill="url(#midnight)"/><g transform="translate(32 32) scale(.84) translate(-32 -32)">')
  .replace("</svg>", "</g></svg>");

const outputs = [
  ["public/icons/icon-192.png", 192, svg],
  ["public/icons/icon-512.png", 512, svg],
  ["public/icons/maskable-512.png", 512, bleed],
  ["public/icons/apple-touch-icon.png", 180, bleed],
];
await mkdir("public/icons", { recursive: true });
const dir = await mkdtemp(join(tmpdir(), "mandala-icons-"));
try {
  for (const [index, [file, size, source]] of outputs.entries()) {
    const page = join(dir, `${size}.html`);
    const shot = join(dir, `${index}.png`);
    const data = Buffer.from(source).toString("base64");
    await writeFile(
      page,
      `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden"><img src="data:image/svg+xml;base64,${data}" width="${size}" height="${size}" style="display:block"></body></html>`,
    );
    execFileSync(browser, [
      "--headless=new",
      `--user-data-dir=${join(dir, "profile")}`,
      "--disable-gpu",
      "--hide-scrollbars",
      "--default-background-color=00000000",
      `--window-size=${size},${size}`,
      `--screenshot=${shot}`,
      pathToFileURL(page).href,
    ], { stdio: "ignore" });
    // The browser can return before the screenshot is on disk.
    for (let i = 0; i < 100 && !existsSync(shot); i++) await new Promise((r) => setTimeout(r, 200));
    if (!existsSync(shot)) throw new Error(`The browser did not render ${file}.`);
    await new Promise((r) => setTimeout(r, 300));
    await copyFile(shot, resolve(file));
    console.log("wrote", file);
  }
} finally {
  // The browser may hold its profile lock for a moment after exiting.
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
}
