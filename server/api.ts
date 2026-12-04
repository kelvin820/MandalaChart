import { attachment, chartFile, type FileStore } from "./files.ts";
import { z } from "zod";
import {
  chartSchema,
  fullPillarOutput,
  keptPhotos,
  fullPlanOutput,
  generationSchema,
  validProgress,
  validateOutput,
  type Chart,
  type Generation,
} from "../src/domain.ts";
import { completeStructured, modelConfig, NvidiaGenerationError, type ModelEnv } from "./llm.ts";
import { dropShareCard, isPublicShare, ownerShare, publicShare } from "./share.ts";
import { ownerCheckins } from "./checkins.ts";
import { dropPhotos, ownerPhotos } from "./photos.ts";
export type Job = {
  requestId: string;
  state: "pending" | "succeeded" | "failed";
  phase?: "pillars" | "actions";
  payload?: unknown;
  error?: string;
  createdAt: number;
};
export interface Store {
  list(owner: string): Promise<Chart[]>;
  get(owner: string, id: string): Promise<Chart | null>;
  byShare(token: string): Promise<{ owner: string; chart: Chart } | null>;
  put(owner: string, c: Chart, expected: number | null): Promise<boolean>;
  delete(owner: string, id: string, expected: number): Promise<boolean>;
  job(owner: string, id: string): Promise<Job | null>;
  reserve(owner: string, j: Job): Promise<boolean>;
  finish(owner: string, j: Job): Promise<void>;
}
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function api(
  request: Request,
  env: ModelEnv,
  store: Store,
  owner: string | null,
  generate: (
    g: Generation,
    e: ModelEnv,
    onActions?: () => Promise<void>,
  ) => Promise<unknown> = completeStructured,
  files?: FileStore,
) {
  const url = new URL(request.url),
    path = url.pathname;
  if (isPublicShare(path)) {
    try {
      return await publicShare(request, store, files);
    } catch {
      return json({ error: "服務暫時無法完成操作，請稍後重試。" }, 500);
    }
  }
  if (!owner) return json({ error: "請先登入後再使用。" }, 401);
  const origin = request.headers.get("Origin");
  if (request.method !== "GET" && origin && origin !== url.origin)
    return json({ error: "不允許跨來源操作。" }, 403);
  try {
    if (path === "/api/backup.json" && request.method === "GET") {
      return attachment(
        JSON.stringify(
          { version: 2, charts: await store.list(owner) },
          null,
          2,
        ),
        "application/json; charset=utf-8",
        "全部曼陀羅表備份.json",
      );
    }
    const exportMatch = path.match(
      /^\/api\/charts\/([a-f0-9-]+)\/export\.(json|svg|pdf)$/,
    );
    if (exportMatch) {
      const id = z.string().uuid().parse(exportMatch[1]);
      const c = await store.get(owner, id);
      if (!c) return json({ error: "找不到這張表。" }, 404);
      const result = await chartFile(request, c, exportMatch[2], owner, files);
      return result ?? json({ error: "不支援這個匯出操作。" }, 405);
    }
    if (path === "/api/config") {
      const config = modelConfig(env);
      return json({
        modelReady: !!config,
        provider: config?.provider ?? null,
        storage: "cloud",
      });
    }
    if (path === "/api/charts" && request.method === "GET")
      return json({ charts: await store.list(owner) });
    if (path === "/api/charts" && request.method === "PUT") {
      const body = z
        .object({
          chart: chartSchema,
          expected: z.number().int().nonnegative().nullable(),
        })
        .parse(await boundedBody(request));
      const existing = await store.get(owner, body.chart.id);
      if (body.expected === null && existing)
        return json({ error: "這張表已存在，請重新載入。" }, 409);
      if (
        body.expected !== null &&
        (!existing || existing.revision !== body.expected)
      )
        return json(
          { error: "內容已在另一個視窗更新。請重新載入後再試。" },
          409,
        );
      const now = new Date().toISOString(),
        c = validProgress({
          ...body.chart,
          // Only the share endpoints change sharing; imports and edits cannot set a token.
          share: existing?.share,
          // Partner firelight is only added by the share page.
          gifts: existing?.gifts ?? [],
          // Photos are only added by the photo route; replaced actions lose theirs.
          photos: keptPhotos(existing, body.chart),
          revision: body.expected === null ? 0 : body.expected + 1,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        });
      if (!(await store.put(owner, c, body.expected)))
        return json({ error: "內容已更新，請重新載入。" }, 409);
      if (existing) await dropPhotos(owner, existing, c, files);
      return json({ chart: c });
    }
    const photos = await ownerPhotos(request, store, owner, files);
    if (photos) return photos;
    const checkins = await ownerCheckins(request, store, owner, () => boundedBody(request), files);
    if (checkins) return checkins;
    const shared = await ownerShare(request, store, owner, files);
    if (shared) return shared;
    const chartMatch = path.match(/^\/api\/charts\/([a-f0-9-]+)$/);
    if (chartMatch) {
      const id = z.string().uuid().parse(chartMatch[1]);
      if (request.method === "GET") {
        const chart = await store.get(owner, id);
        return chart ? json({ chart }) : json({ error: "找不到這張表。" }, 404);
      }
      if (request.method === "DELETE") {
        const rev = z.coerce
          .number()
          .int()
          .nonnegative()
          .parse(url.searchParams.get("revision"));
        const existing = await store.get(owner, id);
        if (!(await store.delete(owner, id, rev)))
          return json({ error: "內容已更新或已刪除，請重新載入。" }, 409);
        if (existing) await dropShareCard(existing, files);
        if (existing) await dropPhotos(owner, existing, null, files);
        return json({ ok: true });
      }
    }
    const jobMatch = path.match(/^\/api\/generations\/([a-f0-9-]+)$/);
    if (jobMatch && request.method === "GET") {
      const job = await store.job(owner, z.string().uuid().parse(jobMatch[1]));
      if (!job) return json({ error: "找不到這次生成。" }, 404);
      if (job.state === "pending" && Date.now() - job.createdAt > 240_000)
        return json({
          ...job,
          state: "failed",
          error: "生成已逾時，原內容仍保留，請重新發起。",
        });
      return json(job);
    }
    if (path === "/api/generations" && request.method === "POST") {
      const input = generationSchema.parse(await boundedBody(request));
      const known = await store.job(owner, input.requestId);
      if (known) return json(known, known.state === "pending" ? 202 : 200);
      if (!modelConfig(env))
        return json(
          {
            error:
              "尚未完成模型設定。你可以先使用範例、手動填表，或複製 Prompt 至外部模型，再匯入結果。",
            code: "MODEL_NOT_CONFIGURED",
          },
          503,
        );
      const job: Job = {
        requestId: input.requestId,
        state: "pending",
        createdAt: Date.now(),
        ...(input.full ? { phase: "pillars" as const } : {}),
      };
      if (!(await store.reserve(owner, job)))
        return json(
          {
            error: "生成頻率較高，請稍候再試（每分鐘最多 6 次、每天 60 次）。",
          },
          429,
        );
      try {
        const raw = await generate(input, env, async () => {
          job.phase = "actions";
          await store.finish(owner, job);
        });
        job.payload = input.full
          ? (input.operation === "pillar" ? fullPillarOutput : fullPlanOutput).parse(raw)
          : validateOutput(input.operation, raw);
        job.state = "succeeded";
      } catch (error) {
        job.state = "failed";
        job.error =
          error instanceof NvidiaGenerationError
            ? error.message
            : "模型生成失敗或逾時，原內容沒有被替換。請稍後重試，或檢查後端模型設定。";
      }
      await store.finish(owner, job);
      return json(job);
    }
    return json({ error: "找不到此操作。" }, 404);
  } catch (e) {
    if (e instanceof ApiProblem) return json({ error: e.message, code: e.code }, e.status);
    if (e instanceof z.ZodError)
      return json(
        { error: "資料格式不符，請檢查必填內容、長度與八項結構。" },
        400,
      );
    return json({ error: "服務暫時無法完成操作，請稍後重試。" }, 500);
  }
}
async function boundedBody(request: Request) {
  if (Number(request.headers.get("Content-Length") || 0) > 300_000)
    throw new z.ZodError([]);
  const reader = request.body?.getReader();
  if (!reader) return {};
  let n = 0,
    s = "";
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > 300_000) {
      await reader.cancel();
      throw new z.ZodError([]);
    }
    s += decoder.decode(value, { stream: true });
  }
  s += decoder.decode();
  try {
    return JSON.parse(s);
  } catch {
    throw new z.ZodError([]);
  }
}
