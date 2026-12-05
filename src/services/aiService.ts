import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { isCloudBackendConfigured, postApiJson } from '../utils/apiClient';

const AI_FUNCTION_NAME =
  (import.meta.env.VITE_SUPABASE_AI_FUNCTION as string | undefined)?.trim() || 'ai-api';

export const AI_MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
] as const;

export type AiModelId = (typeof AI_MODEL_CHAIN)[number];

const BLOCKED_MODEL_REGEX =
  /(?:^gemini-4-hydrogen$|^gemini-1\.|^gemini-2\.0|^gemini-pro$|image|tts|live|transcribe|translate|embedding|audio|omni|veo|lyria|genie)/i;

export type AiErrorCode =
  | 'OFFLINE'
  | 'NOT_DEPLOYED'
  | 'MISSING_API_KEY'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'INVALID_REQUEST'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'UNAVAILABLE';

export class AiServiceError extends Error {
  code: AiErrorCode;
  status?: number;
  userMessage: string;
  attemptedModels: string[];

  constructor(
    code: AiErrorCode,
    userMessage: string,
    status?: number,
    attemptedModels: string[] = []
  ) {
    super(userMessage);
    this.name = 'AiServiceError';
    this.code = code;
    this.status = status;
    this.userMessage = userMessage;
    this.attemptedModels = attemptedModels;
  }
}

export interface AiDegradationResult<T> {
  ok: boolean;
  data: T;
  modelUsed?: string;
  degraded: boolean;
  error?: AiServiceError;
  fallbackMessage?: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'model';
  content: string;
}

export interface AiChatResponse {
  text: string;
  modelUsed?: string;
}

export interface PolishSelectionSuggestion {
  replacement: string;
  styleTag: string;
  reason: string;
}

export interface PolishSelectionParams {
  selectedText: string;
  fullContent?: string;
  title?: string;
  seriesTitle?: string;
  beforeContext?: string;
  afterContext?: string;
  direction?: string;
}

export interface PolishTitleSuggestion {
  title: string;
  styleTag: string;
  reason: string;
}

export interface PolishTitleParams {
  currentTitle?: string;
  content?: string;
  seriesTitle?: string;
  seriesDescription?: string;
  seriesOrder?: number | null;
  previousTitles?: string[];
  direction?: string;
}

export interface ChangelogSummarizeBatchInput {
  batchId: string;
  version: string;
  date?: string;
  releaseNotes?: string;
  commits: Array<{ sha?: string; message: string; date?: string }>;
}

export interface ChangelogSummarizeBatchOutput {
  batchId: string;
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
}

export interface ChangelogSummarizeResponse {
  modelUsed?: string;
  items: ChangelogSummarizeBatchOutput[];
}

const DEFAULT_PER_MODEL_TIMEOUT_MS = 16_000;

export function resolveAiModelChain(preferredModels?: string[]): string[] {
  const candidates = [...(Array.isArray(preferredModels) ? preferredModels : []), ...AI_MODEL_CHAIN];
  const resolved: string[] = [];
  const seen = new Set<string>();

  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().replace(/^models\//i, '');
    if (!normalized) continue;
    if (BLOCKED_MODEL_REGEX.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      resolved.push(normalized);
    }
  }

  return resolved.length > 0 ? resolved : [...AI_MODEL_CHAIN];
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(new AiServiceError('TIMEOUT', 'AI 云端服务响应超时，请稍后重试。', 504));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

function mapServerErrorPayload(
  status: number | undefined,
  serverCode: string | undefined,
  serverMessage: string | undefined,
  fallbackError: string
): AiServiceError {
  const code = String(serverCode || '').toUpperCase();
  const cleanMsg = typeof serverMessage === 'string' && serverMessage.trim() ? serverMessage.trim() : '';

  if (status === 404 || /not found/i.test(cleanMsg)) {
    return new AiServiceError(
      'NOT_DEPLOYED',
      `Supabase 云函数 ${AI_FUNCTION_NAME} 尚未部署或暂不可达，请确认已完成部署。`,
      404
    );
  }

  if (code === 'MISSING_API_KEY' || status === 503) {
    return new AiServiceError(
      'MISSING_API_KEY',
      cleanMsg || '服务端尚未配置 AI_API_KEY，暂无法启用 AI 功能（请联系站长在 Supabase Secrets 中配置）。',
      503
    );
  }

  if (code === 'UPSTREAM_AUTH_ERROR' || status === 401 || status === 403) {
    return new AiServiceError(
      'AUTH_ERROR',
      cleanMsg || '服务端 AI 密钥无效或无权限访问，请检查 Supabase Secrets 中的 AI_API_KEY。',
      status
    );
  }

  if (code === 'RATE_LIMITED' || status === 429) {
    return new AiServiceError(
      'RATE_LIMITED',
      cleanMsg || '当前使用 AI 的读者较多，三级轻量模型队列均暂时繁忙，请稍候片刻再试。',
      429
    );
  }

  if (code === 'INVALID_REQUEST' || status === 400) {
    return new AiServiceError(
      'INVALID_REQUEST',
      cleanMsg || '请求内容格式有误，请检查输入后再试。',
      400
    );
  }

  return new AiServiceError('UNAVAILABLE', cleanMsg || fallbackError, status);
}

async function normalizeInvokeError(err: unknown, fallbackError: string): Promise<AiServiceError> {
  if (err instanceof AiServiceError) {
    return err;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new AiServiceError('OFFLINE', '当前网络已断开，AI 功能需要联网后使用。');
  }

  if (err instanceof FunctionsHttpError) {
    const resp = err.context as Response | undefined;
    const status = resp?.status;
    let parsed: { error?: string; code?: string } | null = null;
    if (resp && typeof resp.clone === 'function') {
      try {
        const text = await resp.clone().text();
        if (text.trim().startsWith('{')) {
          parsed = JSON.parse(text);
        }
      } catch {
        // Ignore JSON parse error on non-JSON error bodies
      }
    }
    return mapServerErrorPayload(status, parsed?.code, parsed?.error, fallbackError);
  }

  if (err instanceof FunctionsRelayError) {
    return new AiServiceError(
      'NETWORK_ERROR',
      `Supabase Edge Function 网关中转异常，请稍后重试或确认 ${AI_FUNCTION_NAME} 函数部署状态。`
    );
  }

  if (err instanceof FunctionsFetchError) {
    return new AiServiceError(
      'NETWORK_ERROR',
      `未能连接到 Supabase 云函数（${AI_FUNCTION_NAME}），请检查网络连接或确认云函数已部署并开启跨域响应头。`
    );
  }

  const rawMsg = err instanceof Error ? err.message : String(err || '');
  if (/failed to fetch|networkerror|load failed|cors/i.test(rawMsg)) {
    return new AiServiceError(
      'NETWORK_ERROR',
      '网络请求受阻，未能访问 Supabase AI 云函数，请检查网络连接后重试。'
    );
  }

  return new AiServiceError('UNAVAILABLE', rawMsg || fallbackError);
}

function isNonRetryableAcrossModels(error: AiServiceError): boolean {
  return (
    error.code === 'OFFLINE' ||
    error.code === 'INVALID_REQUEST' ||
    error.code === 'NOT_DEPLOYED' ||
    error.code === 'MISSING_API_KEY' ||
    error.code === 'AUTH_ERROR'
  );
}

function shouldTryApiFallback(error: AiServiceError): boolean {
  return (
    error.code !== 'OFFLINE' &&
    error.code !== 'INVALID_REQUEST'
  );
}

/**
 * Invokes Supabase Edge Function `ai-api` with sequential 3-tier model-chain degradation:
 * `gemini-3.5-flash-lite` -> `gemini-3.6-flash` -> `gemini-3.8-flash`.
 */
export async function invokeAiChat<T = Record<string, unknown>>(
  body: Record<string, unknown>,
  options: {
    fallbackError?: string;
    timeoutMs?: number;
    models?: string[];
  } = {}
): Promise<T> {
  const fallbackError = options.fallbackError || 'AI 云端服务暂时不可用，请稍后重试。';
  const perModelTimeoutMs = options.timeoutMs ?? DEFAULT_PER_MODEL_TIMEOUT_MS;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AiServiceError('OFFLINE', '当前处于离线状态，AI 功能需要联网后使用。');
  }

  const modelChain = resolveAiModelChain(options.models);
  const attemptedModels: string[] = [];
  let lastError: AiServiceError | null = null;

  for (const model of modelChain) {
    attemptedModels.push(model);

    try {
      const { data, error } = await withTimeout(
        supabase.functions.invoke<T>(AI_FUNCTION_NAME, {
          body: {
            ...body,
            model,
            strictModel: true,
          },
        }),
        perModelTimeoutMs
      );

      if (error) {
        throw await normalizeInvokeError(error, fallbackError);
      }

      if (data && typeof data === 'object') {
        const payload = data as Record<string, unknown>;
        if (typeof payload.error === 'string' && payload.error.trim()) {
          throw mapServerErrorPayload(
            undefined,
            typeof payload.code === 'string' ? payload.code : undefined,
            payload.error,
            fallbackError
          );
        }

        const hasExpectedAiResult =
          typeof payload.text === 'string' ||
          Array.isArray(payload.suggestions) ||
          Array.isArray(payload.items);

        if (!hasExpectedAiResult && typeof payload.message === 'string') {
          throw new AiServiceError(
            'UNAVAILABLE',
            `云函数 ${AI_FUNCTION_NAME} 当前返回了默认示例响应，请将项目中的 ${AI_FUNCTION_NAME} 云函数代码部署到 Supabase 并配置 AI_API_KEY。`,
            undefined,
            attemptedModels
          );
        }

        return {
          ...payload,
          modelUsed: typeof payload.modelUsed === 'string' && payload.modelUsed ? payload.modelUsed : model,
        } as T;
      }

      return data as T;
    } catch (err) {
      const normalized = await normalizeInvokeError(err, fallbackError);
      normalized.attemptedModels = [...attemptedModels];
      lastError = normalized;

      if (isNonRetryableAcrossModels(normalized)) {
        throw normalized;
      }
      // Otherwise degrade to the next model in AI_MODEL_CHAIN (3.5-flash-lite -> 3.6-flash -> 3.8-flash)
    }
  }

  if (lastError) {
    lastError.attemptedModels = attemptedModels;
    throw lastError;
  }

  throw new AiServiceError('UNAVAILABLE', fallbackError, undefined, attemptedModels);
}

/**
 * Universal non-throwing wrapper returning a consistent degraded payload when all models/routes fail.
 */
export async function invokeAiWithFallback<T>(
  body: Record<string, unknown>,
  options: {
    fallbackValue: T;
    fallbackError?: string;
    timeoutMs?: number;
    models?: string[];
  }
): Promise<AiDegradationResult<T>> {
  try {
    const result = await invokeAiChat<T & { modelUsed?: string }>(body, options);
    return {
      ok: true,
      data: result,
      modelUsed: result?.modelUsed,
      degraded: false,
    };
  } catch (err) {
    const normalized = await normalizeInvokeError(
      err,
      options.fallbackError || 'AI 云端服务暂时不可用，已为您切换至降级提示。'
    );
    return {
      ok: false,
      data: options.fallbackValue,
      degraded: true,
      error: normalized,
      fallbackMessage: normalized.userMessage,
    };
  }
}

async function invokeEdgeThenApiFallback<T>(
  body: Record<string, unknown>,
  apiFallbackPath: string | null,
  apiPayload: unknown,
  fallbackError: string
): Promise<T> {
  try {
    return await invokeAiChat<T>(body, { fallbackError });
  } catch (edgeErr) {
    const normalizedEdgeErr = await normalizeInvokeError(edgeErr, fallbackError);

    if (apiFallbackPath && shouldTryApiFallback(normalizedEdgeErr) && isCloudBackendConfigured()) {
      try {
        return await postApiJson<T>(apiFallbackPath, apiPayload, { fallbackError });
      } catch {
        // Keep Edge Function's structured error unless backend route succeeds cleanly across web/preview/native
      }
    }

    throw normalizedEdgeErr;
  }
}

export async function askAiPrompt(
  prompt: string,
  options: { systemInstruction?: string; temperature?: number } = {}
): Promise<AiChatResponse> {
  const data = await invokeAiChat<Partial<AiChatResponse>>(
    {
      task: 'chat',
      prompt,
      ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
      ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
    },
    { fallbackError: 'AI 问答服务暂时不可用，请稍后重试。' }
  );

  return {
    text: typeof data?.text === 'string' ? data.text : '',
    modelUsed: data?.modelUsed,
  };
}

export async function sendAiMessages(
  messages: AiChatMessage[],
  options: { systemInstruction?: string; temperature?: number } = {}
): Promise<AiChatResponse> {
  const data = await invokeAiChat<Partial<AiChatResponse>>(
    {
      task: 'chat',
      messages,
      ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
      ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
    },
    { fallbackError: 'AI 对话服务暂时不可用，请稍后重试。' }
  );

  return {
    text: typeof data?.text === 'string' ? data.text : '',
    modelUsed: data?.modelUsed,
  };
}

export async function askCustomerServiceAi(messages: AiChatMessage[]): Promise<AiChatResponse> {
  const data = await invokeEdgeThenApiFallback<Partial<AiChatResponse>>(
    {
      task: 'customer_service',
      messages,
    },
    '/api/customer-service/chat',
    { messages },
    '智能客服云端通道暂时不可用，请稍后重试或直接联系创办者。'
  );

  const text = typeof data?.text === 'string' ? data.text.trim() : '';
  if (!text) {
    throw new AiServiceError('UNAVAILABLE', '客服助手暂时无法回应，请重试或前往私信联系创办者。');
  }

  return {
    text,
    modelUsed: data?.modelUsed,
  };
}

export async function polishSelectionAi(params: PolishSelectionParams): Promise<{
  suggestions: PolishSelectionSuggestion[];
  modelUsed?: string;
}> {
  const data = await invokeEdgeThenApiFallback<{
    suggestions?: PolishSelectionSuggestion[];
    modelUsed?: string;
  }>(
    {
      task: 'polish_selection',
      ...params,
    },
    '/api/ai/polish-selection',
    params,
    'AI 词句润色服务暂时不可用，请稍后重试。'
  );

  return {
    suggestions: Array.isArray(data?.suggestions) ? data.suggestions : [],
    modelUsed: data?.modelUsed,
  };
}

export async function polishTitleAi(params: PolishTitleParams): Promise<{
  suggestions: PolishTitleSuggestion[];
  modelUsed?: string;
}> {
  const data = await invokeEdgeThenApiFallback<{
    suggestions?: PolishTitleSuggestion[];
    modelUsed?: string;
  }>(
    {
      task: 'polish_title',
      ...params,
    },
    '/api/ai/polish-title',
    params,
    'AI 标题建议服务暂时不可用，请稍后重试。'
  );

  return {
    suggestions: Array.isArray(data?.suggestions) ? data.suggestions : [],
    modelUsed: data?.modelUsed,
  };
}

export async function summarizeChangelogAi(
  batches: ChangelogSummarizeBatchInput[]
): Promise<ChangelogSummarizeResponse> {
  const data = await invokeEdgeThenApiFallback<Partial<ChangelogSummarizeResponse>>(
    {
      task: 'changelog_summarize',
      batches,
    },
    '/api/changelog/summarize',
    { batches },
    'AI 智能转换更新日志暂不可用，已自动切换为原始更新记录。'
  );

  return {
    modelUsed: data?.modelUsed,
    items: Array.isArray(data?.items) ? data.items : [],
  };
}
