import { GoogleGenAI, Type } from "@google/genai";

export const DEFAULT_CHANGELOG_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
];

const SINGLE_MODEL_TIMEOUT_MS = 12000;
const RETRY_DELAY_MS = 1500;
const MAX_ATTEMPTS_PER_MODEL = 2;
const TOTAL_CHAIN_TIMEOUT_MS = 45000;

const RETIRED_MODEL_REGEX = /^(gemini-1\.|gemini-2\.0|gemini-pro$)/i;
const NON_TEXT_MULTIMODAL_REGEX = /(image|tts|live|transcribe|translate|embedding|audio|omni|veo|lyria|genie)/i;

export interface ChangelogCommitInput {
  sha?: string;
  message: string;
  date?: string;
}

export interface ChangelogBatchInput {
  batchId: string;
  version: string;
  date?: string;
  releaseNotes?: string;
  commits: ChangelogCommitInput[];
}

export interface ChangelogBatchOutput {
  batchId: string;
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
}

export interface SummarizeChangelogResult {
  modelUsed: string;
  items: ChangelogBatchOutput[];
}

export function resolveChangelogModelChain(rawOverride?: string): string[] {
  const source = typeof rawOverride === "string" && rawOverride.trim()
    ? rawOverride.split(",")
    : DEFAULT_CHANGELOG_MODELS;

  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const item of source) {
    const normalized = item.trim().replace(/^models\//i, "");
    if (!normalized) continue;
    if (RETIRED_MODEL_REGEX.test(normalized)) continue;
    if (NON_TEXT_MULTIMODAL_REGEX.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      cleaned.push(normalized);
    }
  }

  return cleaned.length > 0 ? cleaned : [...DEFAULT_CHANGELOG_MODELS];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

function isNonRetryableModelError(err: any): boolean {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 404 ||
    msg.includes("404") ||
    msg.includes("not found") ||
    msg.includes("not_found") ||
    msg.includes("unsupported") ||
    msg.includes("is not supported")
  );
}

function isAuthInvalidError(err: any): boolean {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("permission_denied") ||
    msg.includes("api key not valid")
  );
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().replace(/^[•\-*]\s*/, ""))
    .filter((item) => item.length > 0)
    .slice(0, 12);
}

export function sanitizeChangelogBatches(rawBatches: unknown): ChangelogBatchInput[] {
  if (!Array.isArray(rawBatches)) return [];

  return rawBatches
    .slice(0, 6)
    .map((b: any, idx: number) => {
      const batchId = typeof b?.batchId === "string" && b.batchId.trim()
        ? b.batchId.trim().slice(0, 120)
        : `batch-${idx}`;
      const version = typeof b?.version === "string" && b.version.trim()
        ? b.version.trim().slice(0, 64)
        : "近期更新";
      const date = typeof b?.date === "string" ? b.date.trim().slice(0, 40) : "";
      const releaseNotes = typeof b?.releaseNotes === "string" ? b.releaseNotes.trim().slice(0, 3000) : "";
      const commits = Array.isArray(b?.commits)
        ? b.commits
            .filter((c: any) => c && typeof c.message === "string" && c.message.trim().length > 0)
            .slice(0, 25)
            .map((c: any) => ({
              sha: typeof c.sha === "string" ? c.sha.trim().slice(0, 12) : "",
              message: c.message.trim().slice(0, 300),
              date: typeof c.date === "string" ? c.date.trim().slice(0, 30) : "",
            }))
        : [];

      return { batchId, version, date, releaseNotes, commits };
    })
    .filter((b) => Boolean(b.releaseNotes) || b.commits.length > 0);
}

export async function summarizeChangelogWithFallback(
  apiKey: string,
  batches: ChangelogBatchInput[],
  modelOverride = process.env.GEMINI_CHANGELOG_MODELS
): Promise<SummarizeChangelogResult> {
  const models = resolveChangelogModelChain(modelOverride);
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const formattedInput = batches.map((batch) => ({
    batchId: batch.batchId,
    version: batch.version,
    date: batch.date || "",
    releaseNotes: batch.releaseNotes || "",
    commits: batch.commits.map((c) => `${c.sha ? `[${c.sha}] ` : ""}${c.message}`),
  }));

  const prompt = `你是一位面向终端阅读用户的《欲衡阁》产品更新日志编辑。
请根据下方提供的真实 GitHub Releases 与 Commits 记录，为每个版本批次（batchId）撰写自然、通俗、克制且准确的一线中文更新日志。

严格准则：
1. 只能依据提供的数据提炼内容，严禁编造任何未在原始记录中出现的功能、修复或版本号。
2. 将开发者术语（如 commit 前缀、技术栈细节、文件/变量名）转化为普通用户易懂的中文描述（例如区分「新功能」、「体验优化」、「问题修复」）。
3. 如果某批次记录里没有对应分类内容，该数组返回空数组 []，不要强行凑条数。
4. summary 用 1 句精炼自然的中文总结本次版本核心变化（不超过 45 字）。
5. 必须严格保留输入中的 batchId 一一对应返回。

待转换的版本记录：
${JSON.stringify(formattedInput, null, 2)}`;

  const startedAt = Date.now();
  let lastError: Error | null = null;

  for (const modelName of models) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
      const elapsed = Date.now() - startedAt;
      const remainingChainMs = TOTAL_CHAIN_TIMEOUT_MS - elapsed;
      if (remainingChainMs <= 500) {
        throw new Error(
          lastError?.message || "AI 转换更新日志总耗时已达上限，已切换至原始更新记录。"
        );
      }

      const requestTimeoutMs = Math.min(SINGLE_MODEL_TIMEOUT_MS, remainingChainMs);

      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        batchId: { type: Type.STRING },
                        summary: { type: Type.STRING },
                        features: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        improvements: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        fixes: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                      required: ["batchId", "summary", "features", "improvements", "fixes"],
                    },
                  },
                },
                required: ["items"],
              },
            },
          }),
          requestTimeoutMs,
          `Model ${modelName}`
        );

        const rawText = (response.text || "").trim();
        if (!rawText) {
          throw new Error(`Model ${modelName} returned empty response`);
        }

        const parsed = JSON.parse(rawText);
        const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
        const byId = new Map<string, ChangelogBatchOutput>();

        for (const item of rawItems) {
          if (!item || typeof item.batchId !== "string") continue;
          const summary = typeof item.summary === "string" ? item.summary.trim() : "";
          const features = normalizeStringArray(item.features);
          const improvements = normalizeStringArray(item.improvements);
          const fixes = normalizeStringArray(item.fixes);
          if (!summary && features.length === 0 && improvements.length === 0 && fixes.length === 0) {
            continue;
          }
          byId.set(item.batchId, {
            batchId: item.batchId,
            summary: summary || "版本功能优化与稳定性更新。",
            features,
            improvements,
            fixes,
          });
        }

        if (byId.size === 0) {
          throw new Error(`Model ${modelName} produced no valid changelog items`);
        }

        return {
          modelUsed: modelName,
          items: batches
            .map((b) => byId.get(b.batchId))
            .filter((item): item is ChangelogBatchOutput => Boolean(item)),
        };
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (isAuthInvalidError(err)) {
          throw new Error("服务端 GEMINI_API_KEY 无效或权限受限，无法调用 AI 转换。");
        }
        if (isNonRetryableModelError(err)) {
          // Move directly to next fallback model without waiting
          break;
        }
        if (attempt < MAX_ATTEMPTS_PER_MODEL) {
          const remainingAfterFail = TOTAL_CHAIN_TIMEOUT_MS - (Date.now() - startedAt);
          if (remainingAfterFail > RETRY_DELAY_MS + 500) {
            await sleep(RETRY_DELAY_MS);
          } else {
            break;
          }
        }
      }
    }
  }

  throw new Error(
    lastError?.message || "所有 AI 模型均暂时不可用，已切换为原始更新记录。"
  );
}
