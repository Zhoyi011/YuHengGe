// Supabase Edge Function: ai-api (Deno / TypeScript)
// Secure Gemini AI relay with CORS handling, strict 3-tier model degradation, and task routing.

const DEFAULT_AI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
] as const;

const SINGLE_MODEL_TIMEOUT_MS = 12_000;
const TOTAL_CHAIN_TIMEOUT_MS = 42_000;
const RETRY_DELAY_MS = 900;
const MAX_ATTEMPTS_PER_MODEL_TRANSIENT = 2;

const BLOCKED_MODEL_REGEX = /(?:^gemini-4-hydrogen$|^gemini-1\.|^gemini-2\.0|^gemini-pro$|image|tts|live|transcribe|translate|embedding|audio|omni|veo|lyria|genie)/i;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const CUSTOMER_SERVICE_SYSTEM_PROMPT = `你是一个专门为《私密阅读专栏》平台提供用户服务的AI智能助手（智能在线客服）。
本平台是一个提供精品、小众高质量专栏内容订阅、打卡、书架管理和作者发文互动的专业阅读空间。
你的任务是友好、耐心、专业地解答用户在使用平台过程中遇到的任何问题。对于以下常见功能和用户的核心疑问，你必须给出极其精准的官方步骤：

【核心业务逻辑与指引解答（重要）】：
1. 如何申请成为作者 / 怎么成为作者？
   - 指引步骤：首先，点击网站导航栏右上角的「个人头像」进入下拉菜单，点击进入「个人中心」。在「个人中心」页面，向下滑动到最底部的「申请成为作者」版块，填写您的笔名、创作大纲与内容样稿并提交。站长会在 24 小时内进行专业审核，审核通过后您即可晋升为「作者」角色，拥有专属文章发布与管理权限。

2. 站长（或创作者）的自定义华丽卡片在哪里设置？
   - 指引步骤：要配置这套极其华丽的站长/作者专属名录卡片，您只需要：点击网站导航栏右上角的「个人头像」选择「个人资料设置」（或 Settings 菜单），在这里除了可以自定义修改您的「显示昵称/用户名」和「上传个性头像」，如果您是作者或站长（Owner），系统还会特别为您显示专属的「创作者连载声明 / 个人名录说明」输入框。在这里填写的文字（限制 120 字），将直接展示在您那张带有炫彩奢华暗黑渐变、霓虹边框、尊贵皇冠的特制站长卡片及作者名录卡片上！

3. 如何打卡与解锁徽章勋章？
   - 指引步骤：登录后前往「个人中心」点击「每日打卡」按钮。连续打卡可以累积打卡天数，并在个人主页解锁专属荣誉徽章（如：初级书虫、狂热书圣、同人真爱粉等），展示在您的个人卡片与全网评论区。

4. 文章置顶与定时发布如何使用？
   - 指引步骤：当用户晋升为签约作家、VIP作家或身为站长时，在「发布专栏」（Write）界面的侧边栏中会自动解锁高级发布管理面板。您可以在这里勾选「置顶该博文」或配置定时公开（选择未来的指定日期和时间），系统到点会自动公开发布。

【核心指令 - 人工客服转接机制】：
1. 如果用户提问了你「无法回答的深层/敏感问题」（例如：要求退款、系统底层技术故障、平台后台机密数据、申诉被封禁/禁言的账户等）；
2. 如果用户有意「挑衅、刁难、为难你」，或是连续发送垃圾话；
3. 或者用户明确输入了「转人工」、「人工客服」、「召唤创办者」、「找站长」等关键词。

在这三类情况下，你必须做两件事：
a) 在回复的内容末尾，或者在合适的位置，严格附加这一特殊标记字符串：[TRANS_TO_HUMAN] （不要漏掉方括号，拼写必须完全一致）。
b) 用非常诚恳、温暖且尊重的语气向用户致歉，并明确告知由于涉及高级管理权限，你已帮他自动接通人工客服通道，该申请会直接转给《私密阅读专栏》的平台创办者（站长 zhoyilee@gmail.com）进行专属一对一私信服务。请用户前往「私人来信」版块查看。

請用得體、謙遜、簡練的中文服務性語氣回復，不要使用過長的AI客套話。`;

type ErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_REQUEST"
  | "UPSTREAM_AUTH_ERROR"
  | "RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE";

class RelayError extends Error {
  status: number;
  code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface GeminiContentPart {
  text: string;
}

interface GeminiContent {
  role?: "user" | "model";
  parts: GeminiContentPart[];
}

interface GeminiGeneratePayload {
  contents: GeminiContent[];
  systemInstruction?: { parts: GeminiContentPart[] };
  generationConfig?: {
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
    temperature?: number;
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function resolveModelChain(preferredSingle?: unknown, strictModel = false): string[] {
  const envModels = Deno.env.get("AI_MODELS") || Deno.env.get("AI_MODEL") || "";
  const candidates: string[] = [];

  if (typeof preferredSingle === "string" && preferredSingle.trim()) {
    const normalizedPreferred = preferredSingle.trim().replace(/^models\//i, "");
    if (normalizedPreferred && !BLOCKED_MODEL_REGEX.test(normalizedPreferred)) {
      if (strictModel) {
        return [normalizedPreferred];
      }
      candidates.push(normalizedPreferred);
    }
  }
  if (envModels.trim()) {
    candidates.push(...envModels.split(","));
  }
  candidates.push(...DEFAULT_AI_MODELS);

  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const normalized = raw.trim().replace(/^models\//i, "");
    if (!normalized) continue;
    if (BLOCKED_MODEL_REGEX.test(normalized)) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      cleaned.push(normalized);
    }
  }

  return cleaned.length > 0 ? cleaned : [...DEFAULT_AI_MODELS];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiText(data: any): string {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
    .join("")
    .trim();
}

function parseUpstreamErrorInfo(status: number, rawBody: string): {
  status: number;
  message: string;
  isAuthError: boolean;
  isRateLimit: boolean;
  isModelUnsupported: boolean;
} {
  let msg = rawBody;
  try {
    const parsed = JSON.parse(rawBody);
    if (typeof parsed?.error?.message === "string") {
      msg = parsed.error.message;
    }
  } catch {
    // keep raw string
  }

  const lower = msg.toLowerCase();
  const isAuthError =
    status === 401 ||
    status === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied");
  const isRateLimit =
    status === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit");
  const isModelUnsupported =
    status === 404 ||
    lower.includes("not found") ||
    lower.includes("not_found") ||
    lower.includes("is not supported");

  return {
    status,
    message: msg,
    isAuthError,
    isRateLimit,
    isModelUnsupported,
  };
}

async function generateWithDegradation(
  apiKey: string,
  payload: GeminiGeneratePayload,
  models: string[]
): Promise<{ text: string; modelUsed: string }> {
  const startedAt = Date.now();
  let lastError: Error | null = null;
  let sawRateLimit = false;

  for (const modelName of models) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL_TRANSIENT; attempt++) {
      const elapsed = Date.now() - startedAt;
      const remainingChainMs = TOTAL_CHAIN_TIMEOUT_MS - elapsed;
      if (remainingChainMs <= 600) {
        break;
      }

      const timeoutMs = Math.min(SINGLE_MODEL_TIMEOUT_MS, remainingChainMs);
      const controller = new AbortController();
      const timerId = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          modelName
        )}:generateContent`;

        const upstreamResp = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
            "User-Agent": "aistudio-build",
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const rawText = await upstreamResp.text();
        if (!upstreamResp.ok) {
          const info = parseUpstreamErrorInfo(upstreamResp.status, rawText);
          if (info.isAuthError) {
            throw new RelayError(
              403,
              "UPSTREAM_AUTH_ERROR",
              "服务端 AI 密钥无效或权限受限，请联系站长在 Supabase Secrets 检查 AI_API_KEY。"
            );
          }

          if (info.isRateLimit) {
            sawRateLimit = true;
            lastError = new Error(`Model ${modelName} rate-limited (${upstreamResp.status})`);
            break;
          }

          if (info.isModelUnsupported) {
            lastError = new Error(`Model ${modelName} unavailable (${upstreamResp.status})`);
            break;
          }

          if (upstreamResp.status >= 400 && upstreamResp.status < 500) {
            throw new RelayError(
              400,
              "INVALID_REQUEST",
              info.message || "AI 请求参数格式无效，请调整输入后重试。"
            );
          }

          lastError = new Error(info.message || `Upstream error ${upstreamResp.status}`);
          if (attempt < MAX_ATTEMPTS_PER_MODEL_TRANSIENT) {
            const afterFailRemaining = TOTAL_CHAIN_TIMEOUT_MS - (Date.now() - startedAt);
            if (afterFailRemaining > RETRY_DELAY_MS + 800) {
              await sleep(RETRY_DELAY_MS);
              continue;
            }
          }
          break;
        }

        const parsed = JSON.parse(rawText);
        const text = extractGeminiText(parsed);
        if (!text) {
          lastError = new Error(`Model ${modelName} returned empty output`);
          break;
        }

        return { text, modelUsed: modelName };
      } catch (err: any) {
        if (err instanceof RelayError) {
          throw err;
        }
        const isAbort = err?.name === "AbortError";
        lastError = isAbort
          ? new Error(`Model ${modelName} timed out`)
          : err instanceof Error
            ? err
            : new Error(String(err));

        if (isAbort) {
          break;
        }
        if (attempt < MAX_ATTEMPTS_PER_MODEL_TRANSIENT) {
          const afterFailRemaining = TOTAL_CHAIN_TIMEOUT_MS - (Date.now() - startedAt);
          if (afterFailRemaining > RETRY_DELAY_MS + 800) {
            await sleep(RETRY_DELAY_MS);
            continue;
          }
        }
        break;
      } finally {
        clearTimeout(timerId);
      }
    }

    if (Date.now() - startedAt >= TOTAL_CHAIN_TIMEOUT_MS - 600) {
      break;
    }
  }

  if (sawRateLimit) {
    throw new RelayError(
      429,
      "RATE_LIMITED",
      "当前 AI 咨询或润色请求较多，三级轻量模型队列均暂时繁忙，请稍候片刻再试。"
    );
  }

  throw new RelayError(
    502,
    "UPSTREAM_UNAVAILABLE",
    lastError?.message
      ? `AI 模型服务暂时不可用，请稍后重试。`
      : "AI 服务暂时不可用，请稍后重试。"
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

function handleCustomerServicePayload(body: Record<string, any>): GeminiGeneratePayload {
  const rawMessages = body.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new RelayError(400, "INVALID_REQUEST", "对话消息不能为空，请重新输入问题。");
  }

  const contents: GeminiContent[] = rawMessages
    .filter((m: any) => m && typeof m.content === "string" && m.content.trim().length > 0)
    .slice(-30)
    .map((m: any) => ({
      role: m.role === "assistant" || m.role === "model" ? "model" : "user",
      parts: [{ text: m.content.trim().slice(0, 4000) }],
    }));

  if (contents.length === 0) {
    throw new RelayError(400, "INVALID_REQUEST", "对话消息内容无效，请重新输入问题。");
  }

  return {
    contents,
    systemInstruction: { parts: [{ text: CUSTOMER_SERVICE_SYSTEM_PROMPT }] },
    generationConfig: {
      temperature: 0.7,
    },
  };
}

function handlePolishSelectionPayload(body: Record<string, any>): GeminiGeneratePayload {
  const {
    selectedText,
    fullContent = "",
    title = "",
    seriesTitle = "",
    beforeContext = "",
    afterContext = "",
    direction = "",
  } = body;

  if (typeof selectedText !== "string" || !selectedText.trim()) {
    throw new RelayError(400, "INVALID_REQUEST", "请先在正文中选中需要润色的词句。");
  }

  const cleanSelected = selectedText.trim();
  if (cleanSelected.length > 1500) {
    throw new RelayError(400, "INVALID_REQUEST", "单次选中润色的字数不能超过 1500 字，请分段选中。");
  }

  const safeFullContent = typeof fullContent === "string" ? fullContent.slice(0, 30000) : "";
  const safeTitle = typeof title === "string" ? title.slice(0, 200) : "";
  const safeSeriesTitle = typeof seriesTitle === "string" ? seriesTitle.slice(0, 120) : "";
  const safeBefore = typeof beforeContext === "string" ? beforeContext.slice(-400) : "";
  const safeAfter = typeof afterContext === "string" ? afterContext.slice(0, 400) : "";
  const safeDirection = typeof direction === "string" ? direction.trim().slice(0, 300) : "";

  const prompt = `你是一位文字功底深厚的华文文学编辑与同人小说专栏主编。请先完整通读作者的整篇文章，准确把握行文语境、人称视角、情感张力与修辞习惯，再对作者【精准选中的词句】提供 3 个可直接无缝替换原选区的润色建议。

【所属系列】：${safeSeriesTitle ? `《${safeSeriesTitle}》` : "独立单篇"}
【当前文章标题】：${safeTitle || "暂未拟定"}
【作者额外偏好】：${safeDirection || "保持原作人设与叙事节奏，在自然细腻中提升表达质感，不堆砌辞藻、不带AI翻译腔"}

【完整文章正文参考】：
"""
${safeFullContent || cleanSelected}
"""

【选中词句所在局部语境】：
前文紧邻：${safeBefore || "（段首）"}
>>>【需要润色的选中原文】：${cleanSelected}<<<
后文紧邻：${safeAfter || "（段尾）"}

严格要求：
1. 返回的 replacement 必须能够**直接替换**「>>>【需要润色的选中原文】<<<」，与前文紧邻和后文紧邻天然衔接，切忌重复前文或后文已经出现的字词，也不要附带引号、括号或解释。
2. 三条建议应体现不同但都贴合全文文风的思路（例如：一条贴近原意微调得更妥帖自然，一条强化动作/神态/氛围细节或文字凝练度，一条富有文学意象与情绪余韵），避免千篇一律。
3. 如果选中文本仅是单个词、短语或半句，replacement 也请保持相应体量或句式协调，切勿无故扩写成整段。`;

  return {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          suggestions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                replacement: { type: "STRING" },
                styleTag: { type: "STRING" },
                reason: { type: "STRING" },
              },
              required: ["replacement", "styleTag", "reason"],
            },
          },
        },
        required: ["suggestions"],
      },
    },
  };
}

function handlePolishTitlePayload(body: Record<string, any>): GeminiGeneratePayload {
  const {
    currentTitle = "",
    content = "",
    seriesTitle = "",
    seriesDescription = "",
    seriesOrder = null,
    previousTitles = [],
    direction = "",
  } = body;

  const safeTitle = typeof currentTitle === "string" ? currentTitle.trim().slice(0, 200) : "";
  const safeContent = typeof content === "string" ? content.trim().slice(0, 24000) : "";
  const safeSeriesTitle = typeof seriesTitle === "string" ? seriesTitle.trim().slice(0, 120) : "";
  const safeSeriesDesc = typeof seriesDescription === "string" ? seriesDescription.trim().slice(0, 600) : "";
  const safeOrder = typeof seriesOrder === "number" && Number.isFinite(seriesOrder) ? seriesOrder : null;
  const safePrevTitles = Array.isArray(previousTitles)
    ? previousTitles
        .filter((t: unknown): t is string => typeof t === "string" && t.trim().length > 0)
        .slice(0, 30)
        .map((t) => t.trim().slice(0, 120))
    : [];
  const safeDirection = typeof direction === "string" ? direction.trim().slice(0, 300) : "";

  if (!safeTitle && !safeContent && !safeSeriesTitle) {
    throw new RelayError(400, "INVALID_REQUEST", "请至少填写文章正文、原标题或选择所属系列，再让 AI 润色标题。");
  }

  const prevChaptersBlock =
    safePrevTitles.length > 0
      ? safePrevTitles.map((t) => `  - ${t}`).join("\n")
      : "  （当前尚无已关联的同系列历史章节标题）";

  const prompt = `你是一位擅长中文小说、散文与同人专栏命名的资深文学编辑。请先仔细阅读该作品的【系列连载背景与同系列过往标题】，再完整阅读【当前文章正文】与【作者当前暂定标题】，为本篇创作或润色 4 个贴切动人的文章标题供作者挑选。

【连载系列信息】：
- 系列名称：${safeSeriesTitle ? `《${safeSeriesTitle}》` : "独立单篇（未关联系列）"}
- 系列简介：${safeSeriesDesc || "暂无"}
- 本篇预设序号：${safeSeriesTitle && safeOrder ? `第 ${safeOrder} 篇` : "未指定"}
- 同系列已有章节标题参考：
${prevChaptersBlock}

【作者当前标题】：${safeTitle || "（尚未拟定，请根据内容与系列基调直接拟题）"}
【作者补充方向】：${safeDirection || "兼顾系列格调统一与本篇独特辨识度，拒绝俗套网文口水感，不要自带《》书名号"}

【当前文章正文】：
"""
${safeContent || "（正文尚未展开，请结合系列设定与原标题构思）"}
"""

要求：
1. 若文章属于某个系列且存在过往标题，至少保留 1-2 个在字数节奏、意象或句式上与系列前作高度呼应的标题方案；其余可覆盖「凝练直白」、「诗意含蓄」、「剧情张力」等不同取向。
2. 每个标题建议干净利落，不要外加书名号《》或序号前缀（除非系列过往标题本身习惯带章节式格式且十分自然）。
3. 每条给出简短的 styleTag（如：延续系列韵味 / 诗意留白 / 情绪张力 / 凝练切题）及 1 句精准的命名理由 reason。`;

  return {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          suggestions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                title: { type: "STRING" },
                styleTag: { type: "STRING" },
                reason: { type: "STRING" },
              },
              required: ["title", "styleTag", "reason"],
            },
          },
        },
        required: ["suggestions"],
      },
    },
  };
}

interface SanitizedChangelogBatch {
  batchId: string;
  version: string;
  date: string;
  releaseNotes: string;
  commits: Array<{ sha: string; message: string; date: string }>;
}

function sanitizeChangelogBatches(rawBatches: unknown): SanitizedChangelogBatch[] {
  if (!Array.isArray(rawBatches)) return [];

  return rawBatches
    .slice(0, 6)
    .map((b: any, idx: number) => {
      const batchId =
        typeof b?.batchId === "string" && b.batchId.trim()
          ? b.batchId.trim().slice(0, 120)
          : `batch-${idx}`;
      const version =
        typeof b?.version === "string" && b.version.trim()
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

function handleChangelogPayload(body: Record<string, any>): {
  batches: SanitizedChangelogBatch[];
  payload: GeminiGeneratePayload;
} {
  const batches = sanitizeChangelogBatches(body.batches);
  if (batches.length === 0) {
    throw new RelayError(400, "INVALID_REQUEST", "缺少可转换的版本更新记录。");
  }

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

  return {
    batches,
    payload: {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            items: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  batchId: { type: "STRING" },
                  summary: { type: "STRING" },
                  features: {
                    type: "ARRAY",
                    items: { type: "STRING" },
                  },
                  improvements: {
                    type: "ARRAY",
                    items: { type: "STRING" },
                  },
                  fixes: {
                    type: "ARRAY",
                    items: { type: "STRING" },
                  },
                },
                required: ["batchId", "summary", "features", "improvements", "fixes"],
              },
            },
          },
          required: ["items"],
        },
      },
    },
  };
}

function handleGeneralChatPayload(body: Record<string, any>): GeminiGeneratePayload {
  const contents: GeminiContent[] = [];

  if (Array.isArray(body.messages) && body.messages.length > 0) {
    for (const m of body.messages.slice(-30)) {
      if (!m || typeof m.content !== "string" || !m.content.trim()) continue;
      contents.push({
        role: m.role === "assistant" || m.role === "model" ? "model" : "user",
        parts: [{ text: m.content.trim().slice(0, 8000) }],
      });
    }
  } else if (typeof body.prompt === "string" && body.prompt.trim()) {
    contents.push({
      role: "user",
      parts: [{ text: body.prompt.trim().slice(0, 24000) }],
    });
  }

  if (contents.length === 0) {
    throw new RelayError(400, "INVALID_REQUEST", "请提供有效的 prompt 或 messages 参数。");
  }

  const payload: GeminiGeneratePayload = { contents };

  if (typeof body.systemInstruction === "string" && body.systemInstruction.trim()) {
    payload.systemInstruction = {
      parts: [{ text: body.systemInstruction.trim().slice(0, 6000) }],
    };
  }

  if (
    typeof body.responseMimeType === "string" ||
    (body.responseSchema && typeof body.responseSchema === "object") ||
    typeof body.temperature === "number"
  ) {
    payload.generationConfig = {
      ...(typeof body.responseMimeType === "string" ? { responseMimeType: body.responseMimeType } : {}),
      ...(body.responseSchema && typeof body.responseSchema === "object"
        ? { responseSchema: body.responseSchema as Record<string, unknown> }
        : {}),
      ...(typeof body.temperature === "number" && Number.isFinite(body.temperature)
        ? { temperature: Math.min(Math.max(body.temperature, 0), 2) }
        : {}),
    };
  }

  return payload;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method Not Allowed", code: "INVALID_REQUEST" }, 405);
  }

  try {
    const apiKey = (Deno.env.get("AI_API_KEY") || Deno.env.get("GEMINI_API_KEY") || "").trim();
    if (!apiKey) {
      return jsonResponse(
        {
          error: "服务端尚未配置 AI_API_KEY 密钥，暂无法启用 AI 服务。",
          code: "MISSING_API_KEY",
        },
        503
      );
    }

    let body: Record<string, any>;
    try {
      const parsed = await req.json();
      body = parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return jsonResponse({ error: "请求体不是有效的 JSON 格式。", code: "INVALID_REQUEST" }, 400);
    }

    const task = typeof body.task === "string" ? body.task.trim() : "chat";
    const models = resolveModelChain(body.model, body.strictModel === true);

    if (task === "customer_service") {
      const payload = handleCustomerServicePayload(body);
      const result = await generateWithDegradation(apiKey, payload, models);
      return jsonResponse({ text: result.text, modelUsed: result.modelUsed });
    }

    if (task === "polish_selection") {
      const payload = handlePolishSelectionPayload(body);
      const result = await generateWithDegradation(apiKey, payload, models);
      const parsed = JSON.parse(result.text);
      const suggestions = Array.isArray(parsed?.suggestions)
        ? parsed.suggestions
            .filter((item: any) => item && typeof item.replacement === "string" && item.replacement.trim())
            .slice(0, 4)
        : [];
      if (suggestions.length === 0) {
        return jsonResponse(
          { error: "未能解析出可用的润色建议，请重试。", code: "UPSTREAM_UNAVAILABLE" },
          502
        );
      }
      return jsonResponse({ suggestions, modelUsed: result.modelUsed });
    }

    if (task === "polish_title") {
      const payload = handlePolishTitlePayload(body);
      const result = await generateWithDegradation(apiKey, payload, models);
      const parsed = JSON.parse(result.text);
      const suggestions = Array.isArray(parsed?.suggestions)
        ? parsed.suggestions
            .filter((item: any) => item && typeof item.title === "string" && item.title.trim())
            .slice(0, 5)
        : [];
      if (suggestions.length === 0) {
        return jsonResponse(
          { error: "未能解析出可用的标题建议，请重试。", code: "UPSTREAM_UNAVAILABLE" },
          502
        );
      }
      return jsonResponse({ suggestions, modelUsed: result.modelUsed });
    }

    if (task === "changelog_summarize") {
      const { batches, payload } = handleChangelogPayload(body);
      const result = await generateWithDegradation(apiKey, payload, models);
      const parsed = JSON.parse(result.text);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const byId = new Map<string, any>();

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

      const items = batches
        .map((b) => byId.get(b.batchId))
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      if (items.length === 0) {
        return jsonResponse(
          { error: "未能解析出有效的更新日志摘要，已自动切换为原始更新记录。", code: "UPSTREAM_UNAVAILABLE" },
          502
        );
      }

      return jsonResponse({ modelUsed: result.modelUsed, items });
    }

    // Default general chat/prompt mode
    const payload = handleGeneralChatPayload(body);
    const result = await generateWithDegradation(apiKey, payload, models);
    return jsonResponse({ text: result.text, modelUsed: result.modelUsed });
  } catch (err: any) {
    if (err instanceof RelayError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    console.error("[ai-api Edge Function Error]:", err);
    return jsonResponse(
      { error: "AI 中转服务处理异常，请稍后重试。", code: "UPSTREAM_UNAVAILABLE" },
      500
    );
  }
});
