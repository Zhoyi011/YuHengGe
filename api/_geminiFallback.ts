import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";

export const DEFAULT_DEGRADATION_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
] as const;

const SINGLE_MODEL_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 900;
const MAX_ATTEMPTS_PER_MODEL = 2;
const TOTAL_CHAIN_TIMEOUT_MS = 42_000;

const BLOCKED_MODEL_REGEX = /(?:^gemini-4-hydrogen$|^gemini-1\.|^gemini-2\.0|^gemini-pro$|image|tts|live|transcribe|translate|embedding|audio|omni|veo|lyria|genie)/i;

export function resolveDegradationModelChain(rawOverride?: string): string[] {
  const source =
    typeof rawOverride === "string" && rawOverride.trim()
      ? rawOverride.split(",")
      : [...DEFAULT_DEGRADATION_MODELS];

  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const item of source) {
    const normalized = item.trim().replace(/^models\//i, "");
    if (!normalized) continue;
    if (BLOCKED_MODEL_REGEX.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      cleaned.push(normalized);
    }
  }

  return cleaned.length > 0 ? cleaned : [...DEFAULT_DEGRADATION_MODELS];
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
    if (timerId !== null) clearTimeout(timerId);
  }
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

function isImmediateDegradeError(err: any): boolean {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 404 ||
    status === 429 ||
    msg.includes("404") ||
    msg.includes("429") ||
    msg.includes("not found") ||
    msg.includes("not_found") ||
    msg.includes("unsupported") ||
    msg.includes("is not supported") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("rate limit") ||
    msg.includes("timed out")
  );
}

export async function generateContentWithModelDegradation(
  ai: GoogleGenAI,
  params: {
    contents: any;
    config?: Record<string, any>;
    modelOverride?: string;
  }
): Promise<{ response: GenerateContentResponse; modelUsed: string }> {
  const models = resolveDegradationModelChain(params.modelOverride || process.env.AI_MODELS);
  const startedAt = Date.now();
  let lastError: Error | null = null;

  for (const modelName of models) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
      const elapsed = Date.now() - startedAt;
      const remainingMs = TOTAL_CHAIN_TIMEOUT_MS - elapsed;
      if (remainingMs <= 600) {
        throw lastError || new Error("AI 服务响应超时，请稍后重试。");
      }

      const timeoutMs = Math.min(SINGLE_MODEL_TIMEOUT_MS, remainingMs);
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: params.contents,
            config: params.config,
          }),
          timeoutMs,
          `Model ${modelName}`
        );

        const text = (response.text || "").trim();
        if (!text) {
          throw new Error(`Model ${modelName} returned empty output`);
        }

        return { response, modelUsed: modelName };
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (isAuthInvalidError(err)) {
          throw new Error("服务端 AI 密钥无效或权限受限，请联系站长检查配置。");
        }
        if (isImmediateDegradeError(err)) {
          break;
        }
        if (attempt < MAX_ATTEMPTS_PER_MODEL) {
          const afterFailMs = TOTAL_CHAIN_TIMEOUT_MS - (Date.now() - startedAt);
          if (afterFailMs > RETRY_DELAY_MS + 600) {
            await sleep(RETRY_DELAY_MS);
            continue;
          }
        }
        break;
      }
    }
  }

  throw new Error(lastError?.message || "所有降级 AI 模型当前均繁忙或暂不可用，请稍后重试。");
}
