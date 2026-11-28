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
    [`${s.done}/${s.total || 64}`, "行動完成"],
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

  const rowH = Math.min(84, (H - 170 - y) / Math.max(1, s.pillars.length));
  s.pillars.forEach((p, i) => {
    const top = y + i * rowH;
    ctx.fillStyle = ink;
    ctx.font = font(500, 30);
    ctx.fillText(`0${i + 1}  ${wrap(ctx, p.title, 520, 1)[0] ?? ""}`, pad, top);
    ctx.fillStyle = dim;
    ctx.textAlign = "right";
    ctx.fillText(p.total ? `${p.done}/${p.total}` : "未展開", W - pad, top);
    ctx.textAlign = "left";
    const barY = top + 44,
      barW = W - pad * 2;
    ctx.fillStyle = "#2b2838";
    ctx.beginPath();
    ctx.roundRect(pad, barY, barW, 12, 6);
    ctx.fill();
    if (p.total && p.done) {
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.roundRect(pad, barY, Math.max(12, (barW * p.done) / p.total), 12, 6);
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
