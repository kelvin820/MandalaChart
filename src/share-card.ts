import type { ShareSummary } from "./domain.ts";

const W = 1080,
  H = 1350;
const ink = "#f4ead8",
  dim = "#a9a3b6",
  gold = "#e0a33a",
  bg = "#111119";
const font = (weight: number, size: number) =>
  `${weight} ${size}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif`;

function loadImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** Wraps text into at most `max` lines that fit `width`, ending with … when cut. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number) {
  const lines: string[] = [];
  let line = "";
  for (const ch of [...text]) {
    if (ctx.measureText(line + ch).width > width && line) {
      lines.push(line);
      line = ch;
      if (lines.length === max) break;
    } else line += ch;
  }
  if (lines.length < max && line) lines.push(line);
  else if (lines.length === max && line) {
    let last = lines[max - 1];
    while (last && ctx.measureText(last + "…").width > width) last = last.slice(0, -1);
    lines[max - 1] = last + "…";
  }
  return lines;
}

/** Draws the progress card shown when a user shares their chart. */
export async function drawShareCard(s: ShareSummary): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const glow = ctx.createRadialGradient(W / 2, 260, 40, W / 2, 260, 760);
  glow.addColorStop(0, "#2a2540");
  glow.addColorStop(1, bg);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const pad = 88;
  ctx.textBaseline = "top";
  ctx.fillStyle = gold;
  ctx.font = font(600, 30);
  ctx.fillText("願いの曼陀羅 · 我的進度", pad, 92);
  ctx.fillStyle = dim;
  ctx.font = font(400, 26);
  ctx.textAlign = "right";
  ctx.fillText(s.date, W - pad, 96);
  ctx.textAlign = "left";

  ctx.fillStyle = ink;
  ctx.font = font(700, 60);
  const goal = wrap(ctx, s.goal, W - pad * 2, 3);
  goal.forEach((line, i) => ctx.fillText(line, pad, 160 + i * 78));
  let y = 160 + goal.length * 78 + 36;

  const stats: [string, string][] = [
    [`${s.percent}%`, "整體進度"],
    [String(s.week), "近 7 天打卡"],
    [`${s.streak} 天`, "連續打卡"],
  ];
  const col = (W - pad * 2) / 3;
  stats.forEach(([value, label], i) => {
    const x = pad + col * i;
    ctx.fillStyle = gold;
    ctx.font = font(700, 64);
    ctx.fillText(value, x, y);
    ctx.fillStyle = dim;
    ctx.font = font(400, 26);
    ctx.fillText(label, x, y + 80);
  });
  y += 160;

  // One year of check-ins, one square per day, above the footer.
  const heatTop = H - 150 - 150;
  if (s.year?.length) {
    const cell = (W - pad * 2) / 53;
    ctx.fillStyle = dim;
    ctx.font = font(400, 24);
    ctx.fillText(`一年累積 · ${s.activeDays} 天有打卡`, pad, heatTop);
    const shades = ["#2b2838", "#6b5a3d", "#a07a45", "#d29c50", "#ffcb77"];
    const level = (n: number) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4);
    s.year.forEach((n, i) => {
      ctx.fillStyle = shades[level(n)];
      ctx.beginPath();
      ctx.roundRect(pad + Math.floor(i / 7) * cell, heatTop + 40 + (i % 7) * cell, cell - 3, cell - 3, 2);
      ctx.fill();
    });
  }

  const rowH = Math.min(84, ((s.year?.length ? heatTop - 24 : H - 170) - y) / Math.max(1, s.pillars.length));
  s.pillars.forEach((p, i) => {
    const top = y + i * rowH;
    ctx.fillStyle = ink;
    ctx.font = font(500, 30);
    ctx.fillText(`0${i + 1}  ${wrap(ctx, p.title, 520, 1)[0] ?? ""}`, pad, top);
    ctx.fillStyle = dim;
    ctx.textAlign = "right";
    ctx.fillText(p.total ? `${p.percent}%` : "未展開", W - pad, top);
    ctx.textAlign = "left";
    const barY = top + 44,
      barW = W - pad * 2;
    ctx.fillStyle = "#2b2838";
    ctx.beginPath();
    ctx.roundRect(pad, barY, barW, 12, 6);
    ctx.fill();
    if (p.total && p.percent) {
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.roundRect(pad, barY, Math.max(12, (barW * p.percent) / 100), 12, 6);
      ctx.fill();
    }
  });

  const mark = await loadImage("/brand/dayday-mark.png");
  const footY = H - 110;
  if (mark) ctx.drawImage(mark, pad, footY - 6, 64, 64);
  ctx.fillStyle = ink;
  ctx.font = font(600, 28);
  ctx.fillText("DayDay Inc.", pad + (mark ? 80 : 0), footY + 2);
  ctx.fillStyle = dim;
  ctx.font = font(400, 22);
  ctx.fillText("把大目標拆成今天能做的事", pad + (mark ? 80 : 0), footY + 38);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("無法產生分享卡。"))), "image/png"),
  );
}

/** The 1200×630 link-preview image (Open Graph) for a public share page, as JPEG. */
export async function drawOgCard(s: ShareSummary): Promise<Blob> {
  const w = 1200,
    h = 630,
    pad = 64;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const glow = ctx.createRadialGradient(320, 120, 40, 320, 120, 900);
  glow.addColorStop(0, "#2a2540");
  glow.addColorStop(1, bg);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "top";

  const mark = await loadImage("/brand/dayday-mark.png");
  if (mark) ctx.drawImage(mark, pad, 52, 48, 48);
  ctx.fillStyle = gold;
  ctx.font = font(600, 26);
  ctx.fillText("願いの曼陀羅 · 我的進度", pad + (mark ? 62 : 0), 62);

  const left = 560;
  ctx.fillStyle = ink;
  ctx.font = font(700, 50);
  const goal = wrap(ctx, s.goal, left - pad, 4);
  goal.forEach((line, i) => ctx.fillText(line, pad, 140 + i * 66));

  const stats: [string, string][] = [
    [`${s.percent}%`, "整體進度"],
    [String(s.week), "近 7 天打卡"],
    [`${s.streak} 天`, "連續打卡"],
  ];
  stats.forEach(([value, label], i) => {
    const x = pad + i * 168;
    ctx.fillStyle = gold;
    ctx.font = font(700, 44);
    ctx.fillText(value, x, 460);
    ctx.fillStyle = dim;
    ctx.font = font(400, 22);
    ctx.fillText(label, x, 516);
  });

  const x0 = 640,
    barW = w - pad - x0,
    rowH = (h - 2 * 70) / 8;
  s.pillars.forEach((p, i) => {
    const top = 70 + i * rowH;
    ctx.fillStyle = ink;
    ctx.font = font(500, 22);
    ctx.fillText(wrap(ctx, `0${i + 1}  ${p.title}`, barW - 70, 1)[0] ?? "", x0, top);
    ctx.fillStyle = dim;
    ctx.textAlign = "right";
    ctx.fillText(p.total ? `${p.percent}%` : "—", w - pad, top);
    ctx.textAlign = "left";
    ctx.fillStyle = "#2b2838";
    ctx.beginPath();
    ctx.roundRect(x0, top + 32, barW, 8, 4);
    ctx.fill();
    if (p.total && p.percent) {
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.roundRect(x0, top + 32, Math.max(8, (barW * p.percent) / 100), 8, 4);
      ctx.fill();
    }
  });

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("無法產生預覽圖。"))), "image/jpeg", 0.86),
  );
}
