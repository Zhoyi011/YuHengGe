var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express = __toESM(require("express"), 1);
var import_node_http = __toESM(require("node:http"), 1);
var import_path = __toESM(require("path"), 1);
var import_dotenv = __toESM(require("dotenv"), 1);
var import_genai2 = require("@google/genai");

// api/_cors.ts
function setApiCorsHeaders(_req, res) {
  res.setHeader?.("Access-Control-Allow-Origin", "*");
  res.setHeader?.("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader?.(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With"
  );
  res.setHeader?.("Access-Control-Max-Age", "86400");
}
function applyApiCors(req, res) {
  setApiCorsHeaders(req, res);
  if (req.method?.toUpperCase() === "OPTIONS") {
    if (typeof res.end === "function") {
      res.status(200).end();
    } else {
      res.status(200).json({ ok: true });
    }
    return true;
  }
  return false;
}

// api/_changelogAi.ts
var import_genai = require("@google/genai");
var DEFAULT_CHANGELOG_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash"
];
var SINGLE_MODEL_TIMEOUT_MS = 12e3;
var RETRY_DELAY_MS = 1500;
var MAX_ATTEMPTS_PER_MODEL = 2;
var TOTAL_CHAIN_TIMEOUT_MS = 45e3;
var RETIRED_MODEL_REGEX = /^(gemini-1\.|gemini-2\.0|gemini-pro$)/i;
var NON_TEXT_MULTIMODAL_REGEX = /(image|tts|live|transcribe|translate|embedding|audio|omni|veo|lyria|genie)/i;
function resolveChangelogModelChain(rawOverride) {
  const source = typeof rawOverride === "string" && rawOverride.trim() ? rawOverride.split(",") : DEFAULT_CHANGELOG_MODELS;
  const cleaned = [];
  const seen = /* @__PURE__ */ new Set();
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
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function withTimeout(promise, timeoutMs, label) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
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
function isNonRetryableModelError(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || "").toLowerCase();
  return status === 404 || msg.includes("404") || msg.includes("not found") || msg.includes("not_found") || msg.includes("unsupported") || msg.includes("is not supported");
}
function isAuthInvalidError(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || "").toLowerCase();
  return status === 401 || status === 403 || msg.includes("api_key_invalid") || msg.includes("permission_denied") || msg.includes("api key not valid");
}
function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === "string").map((item) => item.trim().replace(/^[•\-*]\s*/, "")).filter((item) => item.length > 0).slice(0, 12);
}
function sanitizeChangelogBatches(rawBatches) {
  if (!Array.isArray(rawBatches)) return [];
  return rawBatches.slice(0, 6).map((b, idx) => {
    const batchId = typeof b?.batchId === "string" && b.batchId.trim() ? b.batchId.trim().slice(0, 120) : `batch-${idx}`;
    const version = typeof b?.version === "string" && b.version.trim() ? b.version.trim().slice(0, 64) : "\u8FD1\u671F\u66F4\u65B0";
    const date = typeof b?.date === "string" ? b.date.trim().slice(0, 40) : "";
    const releaseNotes = typeof b?.releaseNotes === "string" ? b.releaseNotes.trim().slice(0, 3e3) : "";
    const commits = Array.isArray(b?.commits) ? b.commits.filter((c) => c && typeof c.message === "string" && c.message.trim().length > 0).slice(0, 25).map((c) => ({
      sha: typeof c.sha === "string" ? c.sha.trim().slice(0, 12) : "",
      message: c.message.trim().slice(0, 300),
      date: typeof c.date === "string" ? c.date.trim().slice(0, 30) : ""
    })) : [];
    return { batchId, version, date, releaseNotes, commits };
  }).filter((b) => Boolean(b.releaseNotes) || b.commits.length > 0);
}
async function summarizeChangelogWithFallback(apiKey, batches, modelOverride = process.env.GEMINI_CHANGELOG_MODELS) {
  const models = resolveChangelogModelChain(modelOverride);
  const ai = new import_genai.GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
  const formattedInput = batches.map((batch) => ({
    batchId: batch.batchId,
    version: batch.version,
    date: batch.date || "",
    releaseNotes: batch.releaseNotes || "",
    commits: batch.commits.map((c) => `${c.sha ? `[${c.sha}] ` : ""}${c.message}`)
  }));
  const prompt = `\u4F60\u662F\u4E00\u4F4D\u9762\u5411\u7EC8\u7AEF\u9605\u8BFB\u7528\u6237\u7684\u300A\u6B32\u8861\u9601\u300B\u4EA7\u54C1\u66F4\u65B0\u65E5\u5FD7\u7F16\u8F91\u3002
\u8BF7\u6839\u636E\u4E0B\u65B9\u63D0\u4F9B\u7684\u771F\u5B9E GitHub Releases \u4E0E Commits \u8BB0\u5F55\uFF0C\u4E3A\u6BCF\u4E2A\u7248\u672C\u6279\u6B21\uFF08batchId\uFF09\u64B0\u5199\u81EA\u7136\u3001\u901A\u4FD7\u3001\u514B\u5236\u4E14\u51C6\u786E\u7684\u4E00\u7EBF\u4E2D\u6587\u66F4\u65B0\u65E5\u5FD7\u3002

\u4E25\u683C\u51C6\u5219\uFF1A
1. \u53EA\u80FD\u4F9D\u636E\u63D0\u4F9B\u7684\u6570\u636E\u63D0\u70BC\u5185\u5BB9\uFF0C\u4E25\u7981\u7F16\u9020\u4EFB\u4F55\u672A\u5728\u539F\u59CB\u8BB0\u5F55\u4E2D\u51FA\u73B0\u7684\u529F\u80FD\u3001\u4FEE\u590D\u6216\u7248\u672C\u53F7\u3002
2. \u5C06\u5F00\u53D1\u8005\u672F\u8BED\uFF08\u5982 commit \u524D\u7F00\u3001\u6280\u672F\u6808\u7EC6\u8282\u3001\u6587\u4EF6/\u53D8\u91CF\u540D\uFF09\u8F6C\u5316\u4E3A\u666E\u901A\u7528\u6237\u6613\u61C2\u7684\u4E2D\u6587\u63CF\u8FF0\uFF08\u4F8B\u5982\u533A\u5206\u300C\u65B0\u529F\u80FD\u300D\u3001\u300C\u4F53\u9A8C\u4F18\u5316\u300D\u3001\u300C\u95EE\u9898\u4FEE\u590D\u300D\uFF09\u3002
3. \u5982\u679C\u67D0\u6279\u6B21\u8BB0\u5F55\u91CC\u6CA1\u6709\u5BF9\u5E94\u5206\u7C7B\u5185\u5BB9\uFF0C\u8BE5\u6570\u7EC4\u8FD4\u56DE\u7A7A\u6570\u7EC4 []\uFF0C\u4E0D\u8981\u5F3A\u884C\u51D1\u6761\u6570\u3002
4. summary \u7528 1 \u53E5\u7CBE\u70BC\u81EA\u7136\u7684\u4E2D\u6587\u603B\u7ED3\u672C\u6B21\u7248\u672C\u6838\u5FC3\u53D8\u5316\uFF08\u4E0D\u8D85\u8FC7 45 \u5B57\uFF09\u3002
5. \u5FC5\u987B\u4E25\u683C\u4FDD\u7559\u8F93\u5165\u4E2D\u7684 batchId \u4E00\u4E00\u5BF9\u5E94\u8FD4\u56DE\u3002

\u5F85\u8F6C\u6362\u7684\u7248\u672C\u8BB0\u5F55\uFF1A
${JSON.stringify(formattedInput, null, 2)}`;
  const startedAt = Date.now();
  let lastError = null;
  for (const modelName of models) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
      const elapsed = Date.now() - startedAt;
      const remainingChainMs = TOTAL_CHAIN_TIMEOUT_MS - elapsed;
      if (remainingChainMs <= 500) {
        throw new Error(
          lastError?.message || "AI \u8F6C\u6362\u66F4\u65B0\u65E5\u5FD7\u603B\u8017\u65F6\u5DF2\u8FBE\u4E0A\u9650\uFF0C\u5DF2\u5207\u6362\u81F3\u539F\u59CB\u66F4\u65B0\u8BB0\u5F55\u3002"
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
                type: import_genai.Type.OBJECT,
                properties: {
                  items: {
                    type: import_genai.Type.ARRAY,
                    items: {
                      type: import_genai.Type.OBJECT,
                      properties: {
                        batchId: { type: import_genai.Type.STRING },
                        summary: { type: import_genai.Type.STRING },
                        features: {
                          type: import_genai.Type.ARRAY,
                          items: { type: import_genai.Type.STRING }
                        },
                        improvements: {
                          type: import_genai.Type.ARRAY,
                          items: { type: import_genai.Type.STRING }
                        },
                        fixes: {
                          type: import_genai.Type.ARRAY,
                          items: { type: import_genai.Type.STRING }
                        }
                      },
                      required: ["batchId", "summary", "features", "improvements", "fixes"]
                    }
                  }
                },
                required: ["items"]
              }
            }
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
        const byId = /* @__PURE__ */ new Map();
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
            summary: summary || "\u7248\u672C\u529F\u80FD\u4F18\u5316\u4E0E\u7A33\u5B9A\u6027\u66F4\u65B0\u3002",
            features,
            improvements,
            fixes
          });
        }
        if (byId.size === 0) {
          throw new Error(`Model ${modelName} produced no valid changelog items`);
        }
        return {
          modelUsed: modelName,
          items: batches.map((b) => byId.get(b.batchId)).filter((item) => Boolean(item))
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (isAuthInvalidError(err)) {
          throw new Error("\u670D\u52A1\u7AEF GEMINI_API_KEY \u65E0\u6548\u6216\u6743\u9650\u53D7\u9650\uFF0C\u65E0\u6CD5\u8C03\u7528 AI \u8F6C\u6362\u3002");
        }
        if (isNonRetryableModelError(err)) {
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
    lastError?.message || "\u6240\u6709 AI \u6A21\u578B\u5747\u6682\u65F6\u4E0D\u53EF\u7528\uFF0C\u5DF2\u5207\u6362\u4E3A\u539F\u59CB\u66F4\u65B0\u8BB0\u5F55\u3002"
  );
}

// server.ts
import_dotenv.default.config();
var app = (0, import_express.default)();
app.use(import_express.default.json({ limit: "2mb" }));
app.use("/api", (req, res, next) => {
  if (applyApiCors(req, res)) return;
  next();
});
var PORT = Number(process.env.PORT) || 3e3;
var cachedAi = null;
function getGeminiClient() {
  if (!cachedAi) {
    cachedAi = new import_genai2.GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return cachedAi;
}
app.post("/api/customer-service/chat", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u6682\u65F6\u65E0\u6CD5\u542F\u7528\u667A\u80FD\u5BA2\u670D\u3002" });
    }
    const { messages } = req.body;
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Invalid messages array" });
    }
    const systemPrompt = `\u4F60\u662F\u4E00\u4E2A\u4E13\u95E8\u4E3A\u300A\u79C1\u5BC6\u9605\u8BFB\u4E13\u680F\u300B\u5E73\u53F0\u63D0\u4F9B\u7528\u6237\u670D\u52A1\u7684AI\u667A\u80FD\u52A9\u624B\uFF08\u667A\u80FD\u5728\u7EBF\u5BA2\u670D\uFF09\u3002
\u672C\u5E73\u53F0\u662F\u4E00\u4E2A\u63D0\u4F9B\u7CBE\u54C1\u3001\u5C0F\u4F17\u9AD8\u8D28\u91CF\u4E13\u680F\u5185\u5BB9\u8BA2\u9605\u3001\u6253\u5361\u3001\u4E66\u67B6\u7BA1\u7406\u548C\u4F5C\u8005\u53D1\u6587\u4E92\u52A8\u7684\u4E13\u4E1A\u9605\u8BFB\u7A7A\u95F4\u3002
\u4F60\u7684\u4EFB\u52A1\u662F\u53CB\u597D\u3001\u8010\u5FC3\u3001\u4E13\u4E1A\u5730\u89E3\u7B54\u7528\u6237\u5728\u4F7F\u7528\u5E73\u53F0\u8FC7\u7A0B\u4E2D\u9047\u5230\u7684\u4EFB\u4F55\u95EE\u9898\u3002\u5BF9\u4E8E\u4EE5\u4E0B\u5E38\u89C1\u529F\u80FD\u548C\u7528\u6237\u7684\u6838\u5FC3\u7591\u95EE\uFF0C\u4F60\u5FC5\u987B\u7ED9\u51FA\u6781\u5176\u7CBE\u51C6\u7684\u5B98\u65B9\u6B65\u9AA4\uFF1A

\u3010\u6838\u5FC3\u4E1A\u52A1\u903B\u8F91\u4E0E\u6307\u5F15\u89E3\u7B54\uFF08\u91CD\u8981\uFF09\u3011\uFF1A
1. \u5982\u4F55\u7533\u8BF7\u6210\u4E3A\u4F5C\u8005 / \u600E\u4E48\u6210\u4E3A\u4F5C\u8005\uFF1F
   - \u6307\u5F15\u6B65\u9AA4\uFF1A\u9996\u5148\uFF0C\u70B9\u51FB\u7F51\u7AD9\u5BFC\u822A\u680F\u53F3\u4E0A\u89D2\u7684\u300C\u4E2A\u4EBA\u5934\u50CF\u300D\u8FDB\u5165\u4E0B\u62C9\u83DC\u5355\uFF0C\u70B9\u51FB\u8FDB\u5165\u300C\u4E2A\u4EBA\u4E2D\u5FC3\u300D\u3002\u5728\u300C\u4E2A\u4EBA\u4E2D\u5FC3\u300D\u9875\u9762\uFF0C\u5411\u4E0B\u6ED1\u52A8\u5230\u6700\u5E95\u90E8\u7684\u300C\u7533\u8BF7\u6210\u4E3A\u4F5C\u8005\u300D\u7248\u5757\uFF0C\u586B\u5199\u60A8\u7684\u7B14\u540D\u3001\u521B\u4F5C\u5927\u7EB2\u4E0E\u5185\u5BB9\u6837\u7A3F\u5E76\u63D0\u4EA4\u3002\u7AD9\u957F\u4F1A\u5728 24 \u5C0F\u65F6\u5185\u8FDB\u884C\u4E13\u4E1A\u5BA1\u6838\uFF0C\u5BA1\u6838\u901A\u8FC7\u540E\u60A8\u5373\u53EF\u664B\u5347\u4E3A\u300C\u4F5C\u8005\u300D\u89D2\u8272\uFF0C\u62E5\u6709\u4E13\u5C5E\u6587\u7AE0\u53D1\u5E03\u4E0E\u7BA1\u7406\u6743\u9650\u3002

2. \u7AD9\u957F\uFF08\u6216\u521B\u4F5C\u8005\uFF09\u7684\u81EA\u5B9A\u4E49\u534E\u4E3D\u5361\u7247\u5728\u54EA\u91CC\u8BBE\u7F6E\uFF1F
   - \u6307\u5F15\u6B65\u9AA4\uFF1A\u8981\u914D\u7F6E\u8FD9\u5957\u6781\u5176\u534E\u4E3D\u7684\u7AD9\u957F/\u4F5C\u8005\u4E13\u5C5E\u540D\u5F55\u5361\u7247\uFF0C\u60A8\u53EA\u9700\u8981\uFF1A\u70B9\u51FB\u7F51\u7AD9\u5BFC\u822A\u680F\u53F3\u4E0A\u89D2\u7684\u300C\u4E2A\u4EBA\u5934\u50CF\u300D\u9009\u62E9\u300C\u4E2A\u4EBA\u8D44\u6599\u8BBE\u7F6E\u300D\uFF08\u6216 Settings \u83DC\u5355\uFF09\uFF0C\u5728\u8FD9\u91CC\u9664\u4E86\u53EF\u4EE5\u81EA\u5B9A\u4E49\u4FEE\u6539\u60A8\u7684\u300C\u663E\u793A\u6635\u79F0/\u7528\u6237\u540D\u300D\u548C\u300C\u4E0A\u4F20\u4E2A\u6027\u5934\u50CF\u300D\uFF0C\u5982\u679C\u60A8\u662F\u4F5C\u8005\u6216\u7AD9\u957F\uFF08Owner\uFF09\uFF0C\u7CFB\u7EDF\u8FD8\u4F1A\u7279\u522B\u4E3A\u60A8\u663E\u793A\u4E13\u5C5E\u7684\u300C\u521B\u4F5C\u8005\u8FDE\u8F7D\u58F0\u660E / \u4E2A\u4EBA\u540D\u5F55\u8BF4\u660E\u300D\u8F93\u5165\u6846\u3002\u5728\u8FD9\u91CC\u586B\u5199\u7684\u6587\u5B57\uFF08\u9650\u5236 120 \u5B57\uFF09\uFF0C\u5C06\u76F4\u63A5\u5C55\u793A\u5728\u60A8\u90A3\u5F20\u5E26\u6709\u70AB\u5F69\u5962\u534E\u6697\u9ED1\u6E10\u53D8\u3001\u9713\u8679\u8FB9\u6846\u3001\u5C0A\u8D35\u7687\u51A0\u7684\u7279\u5236\u7AD9\u957F\u5361\u7247\u53CA\u4F5C\u8005\u540D\u5F55\u5361\u7247\u4E0A\uFF01

3. \u5982\u4F55\u6253\u5361\u4E0E\u89E3\u9501\u5FBD\u7AE0\u52CB\u7AE0\uFF1F
   - \u6307\u5F15\u6B65\u9AA4\uFF1A\u767B\u5F55\u540E\u524D\u5F80\u300C\u4E2A\u4EBA\u4E2D\u5FC3\u300D\u70B9\u51FB\u300C\u6BCF\u65E5\u6253\u5361\u300D\u6309\u94AE\u3002\u8FDE\u7EED\u6253\u5361\u53EF\u4EE5\u7D2F\u79EF\u6253\u5361\u5929\u6570\uFF0C\u5E76\u5728\u4E2A\u4EBA\u4E3B\u9875\u89E3\u9501\u4E13\u5C5E\u8363\u8A89\u5FBD\u7AE0\uFF08\u5982\uFF1A\u521D\u7EA7\u4E66\u866B\u3001\u72C2\u70ED\u4E66\u5723\u3001\u540C\u4EBA\u771F\u7231\u7C89\u7B49\uFF09\uFF0C\u5C55\u793A\u5728\u60A8\u7684\u4E2A\u4EBA\u5361\u7247\u4E0E\u5168\u7F51\u8BC4\u8BBA\u533A\u3002

4. \u6587\u7AE0\u7F6E\u9876\u4E0E\u5B9A\u65F6\u53D1\u5E03\u5982\u4F55\u4F7F\u7528\uFF1F
   - \u6307\u5F15\u6B65\u9AA4\uFF1A\u5F53\u7528\u6237\u664B\u5347\u4E3A\u7B7E\u7EA6\u4F5C\u5BB6\u3001VIP\u4F5C\u5BB6\u6216\u8EAB\u4E3A\u7AD9\u957F\u65F6\uFF0C\u5728\u300C\u53D1\u5E03\u4E13\u680F\u300D\uFF08Write\uFF09\u754C\u9762\u7684\u4FA7\u8FB9\u680F\u4E2D\u4F1A\u81EA\u52A8\u89E3\u9501\u9AD8\u7EA7\u53D1\u5E03\u7BA1\u7406\u9762\u677F\u3002\u60A8\u53EF\u4EE5\u5728\u8FD9\u91CC\u52FE\u9009\u300C\u7F6E\u9876\u8BE5\u535A\u6587\u300D\u6216\u914D\u7F6E\u5B9A\u65F6\u516C\u5F00\uFF08\u9009\u62E9\u672A\u6765\u7684\u6307\u5B9A\u65E5\u671F\u548C\u65F6\u95F4\uFF09\uFF0C\u7CFB\u7EDF\u5230\u70B9\u4F1A\u81EA\u52A8\u516C\u5F00\u53D1\u5E03\u3002

\u3010\u6838\u5FC3\u6307\u4EE4 - \u4EBA\u5DE5\u5BA2\u670D\u8F6C\u63A5\u673A\u5236\u3011\uFF1A
1. \u5982\u679C\u7528\u6237\u63D0\u95EE\u4E86\u4F60\u300C\u65E0\u6CD5\u56DE\u7B54\u7684\u6DF1\u5C42/\u654F\u611F\u95EE\u9898\u300D\uFF08\u4F8B\u5982\uFF1A\u8981\u6C42\u9000\u6B3E\u3001\u7CFB\u7EDF\u5E95\u5C42\u6280\u672F\u6545\u969C\u3001\u5E73\u53F0\u540E\u53F0\u673A\u5BC6\u6570\u636E\u3001\u7533\u8BC9\u88AB\u5C01\u7981/\u7981\u8A00\u7684\u8D26\u6237\u7B49\uFF09\uFF1B
2. \u5982\u679C\u7528\u6237\u6709\u610F\u300C\u6311\u8845\u3001\u5201\u96BE\u3001\u4E3A\u96BE\u4F60\u300D\uFF0C\u6216\u662F\u8FDE\u7EED\u53D1\u9001\u5783\u573E\u8BDD\uFF1B
3. \u6216\u8005\u7528\u6237\u660E\u786E\u8F93\u5165\u4E86\u300C\u8F6C\u4EBA\u5DE5\u300D\u3001\u300C\u4EBA\u5DE5\u5BA2\u670D\u300D\u3001\u300C\u53EC\u5524\u521B\u529E\u8005\u300D\u3001\u300C\u627E\u7AD9\u957F\u300D\u7B49\u5173\u952E\u8BCD\u3002

\u5728\u8FD9\u4E09\u7C7B\u60C5\u51B5\u4E0B\uFF0C\u4F60\u5FC5\u987B\u505A\u4E24\u4EF6\u4E8B\uFF1A
a) \u5728\u56DE\u590D\u7684\u5185\u5BB9\u672B\u5C3E\uFF0C\u6216\u8005\u5728\u5408\u9002\u7684\u4F4D\u7F6E\uFF0C\u4E25\u683C\u9644\u52A0\u8FD9\u4E00\u7279\u6B8A\u6807\u8BB0\u5B57\u7B26\u4E32\uFF1A[TRANS_TO_HUMAN] \uFF08\u4E0D\u8981\u6F0F\u6389\u65B9\u62EC\u53F7\uFF0C\u62FC\u5199\u5FC5\u987B\u5B8C\u5168\u4E00\u81F4\uFF09\u3002
b) \u7528\u975E\u5E38\u8BDA\u6073\u3001\u6E29\u6696\u4E14\u5C0A\u91CD\u7684\u8BED\u6C14\u5411\u7528\u6237\u81F4\u6B49\uFF0C\u5E76\u660E\u786E\u544A\u77E5\u7531\u4E8E\u6D89\u53CA\u9AD8\u7EA7\u7BA1\u7406\u6743\u9650\uFF0C\u4F60\u5DF2\u5E2E\u4ED6\u81EA\u52A8\u63A5\u901A\u4EBA\u5DE5\u5BA2\u670D\u901A\u9053\uFF0C\u8BE5\u7533\u8BF7\u4F1A\u76F4\u63A5\u8F6C\u7ED9\u300A\u79C1\u5BC6\u9605\u8BFB\u4E13\u680F\u300B\u7684\u5E73\u53F0\u521B\u529E\u8005\uFF08\u7AD9\u957F zhoyilee@gmail.com\uFF09\u8FDB\u884C\u4E13\u5C5E\u4E00\u5BF9\u4E00\u79C1\u4FE1\u670D\u52A1\u3002\u8BF7\u7528\u6237\u524D\u5F80\u300C\u79C1\u4EBA\u6765\u4FE1\u300D\u7248\u5757\u67E5\u770B\u3002

\u8ACB\u7528\u5F97\u9AD4\u3001\u8B19\u905C\u3001\u7C21\u7DF4\u7684\u4E2D\u6587\u670D\u52D9\u6027\u8A9E\u6C23\u56DE\u5FA9\uFF0C\u4E0D\u8981\u4F7F\u7528\u904E\u9577\u7684AI\u5BA2\u5957\u8A71\u3002`;
    const contents = messages.map((m) => {
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      };
    });
    const response = await getGeminiClient().models.generateContent({
      model: "gemini-3.5-flash",
      contents,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.7
      }
    });
    const botText = response.text || "\u5BA2\u670D\u52A9\u624B\u6682\u65F6\u65E0\u6CD5\u56DE\u5E94\uFF0C\u8BF7\u91CD\u8BD5\u6216\u524D\u5F80\u79C1\u4FE1\u8054\u7CFB\u521B\u529E\u8005\u3002";
    res.json({ text: botText });
  } catch (error) {
    console.error("Gemini Customer Service API Error:", error);
    res.status(500).json({ error: "\u670D\u52A1\u5668\u667A\u80FD\u5BA2\u670D\u5904\u7406\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
  }
});
app.post("/api/tts/generate", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u6682\u65F6\u65E0\u6CD5\u542F\u7528 AI \u8BED\u97F3\u6717\u8BFB\u3002" });
    }
    const { text, voice, toneStyle, enableGaspEnhancement } = req.body;
    if (!text || typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "\u8F93\u5165\u6587\u672C\u65E0\u6548\u6216\u4E3A\u7A7A" });
    }
    const selectedVoice = voice || "Zephyr";
    const selectedToneStyle = toneStyle || "calm";
    let cleanedText = text;
    if (enableGaspEnhancement) {
      const preprocessPrompt = `\u4F60\u662F\u4E00\u4E2A\u9AD8\u7EA7\u6709\u58F0\u4E66\u5267\u672C\u7F16\u8F91\uFF0C\u4E13\u95E8\u5BF9\u540C\u4EBA\u5C0F\u8BF4\u3001\u60C5\u611F\u6545\u4E8B\u3001\u6216\u5C0F\u8BF4\u6587\u672C\u8FDB\u884C\u9884\u5904\u7406\uFF0C\u4EE5\u8BA9\u8BED\u97F3\u5408\u6210\u7CFB\u7EDF(TTS)\u6717\u8BFB\u51FA\u6781\u81F4\u903C\u771F\u3001\u81EA\u7136\u4E14\u6781\u5177\u60C5\u7EEA\u611F\u67D3\u529B\u7684\u6548\u679C\u3002
\u5F53\u524D\u8981\u6717\u8BFB\u7684\u6587\u672C\u53EF\u80FD\u5305\u542B\u62EC\u53F7\u3001\u5947\u602A\u6392\u7248\u6807\u8BB0\uFF0C\u4EE5\u53CA\u53EF\u80FD\u8868\u793A\u5A07\u5598\u3001\u53F9\u606F\u3001\u547C\u5438\u7684\u8C61\u58F0\u8BCD\uFF08\u5982\u300C\u554A\u2026\u2026\u54C8\u554A\u2026\u2026\u300D\u3001\u300C\u5514\u3001\u5514\u55EF\u2026\u2026\u300D\u3001\u300C\u547C\u2026\u2026\u300D\uFF09\u3002

\u4F60\u7684\u4EFB\u52A1\u662F\u5BF9\u6587\u672C\u8FDB\u884C\u667A\u80FD\u9884\u5904\u7406\uFF0C\u9075\u5FAA\u4EE5\u4E0B\u51C6\u5219\uFF1A
1. \u7EDD\u5BF9\u4FDD\u7559\u5E76\u63D0\u70BC\u539F\u6587\u672C\u4E2D\u7684\u60C5\u7EEA\u6CE2\u52A8\uFF0C\u5C06\u4E0D\u89C4\u8303\u7684\u5598\u606F\u3001\u53F9\u606F\u7B26\u53F7\u8F6C\u5316\u4E3A\u9002\u5408TTS\u6717\u8BFB\u7684\u81EA\u7136\u505C\u987F\u4E0E\u8BED\u8C03\u3002
2. \u5C06\u65E0\u6CD5\u6717\u8BFB\u7684\u5947\u602A\u7B26\u53F7\uFF08\u5982\u300C\u2665\u300D\u3001\u300C~\u300D\u3001\u300C\u2605\u300D\u3001\u300C\u25C6\u300D\u3001\u300C*\u300D\u3001\u591A\u4F59\u7684\u7A7A\u884C\u6216\u62EC\u53F7\uFF09\u5F7B\u5E95\u79FB\u9664\u6216\u8F6C\u5316\u4E3A\u81EA\u7136\u7684\u8BED\u97F3\u505C\u987F\uFF08\u7528\u9017\u53F7\u6216\u7701\u7565\u53F7\u300C...\u300D\uFF09\u3002
3. \u5982\u679C\u6587\u672C\u5305\u542B\u660E\u663E\u5E26\u6709\u60C5\u7EEA\u7684\u8BCD\u6C47\uFF0C\u901A\u8FC7\u5408\u7406\u6DFB\u52A0\u4E2D\u6587\u6807\u70B9\u7B26\u53F7\uFF08\u4F8B\u5982\u300C\u3001\u300D\u3001\u300C\u2026\u2026\u300D\uFF09\u6765\u5FAE\u8C03\u8BED\u901F\uFF0C\u5F15\u5BFCTTS\u751F\u6210\u5FAE\u5C0F\u3001\u611F\u6027\u7684\u505C\u987F\uFF0C\u4F7F\u5176\u542C\u8D77\u6765\u50CF\u81EA\u7136\u7684\u547C\u5438\uFF0C\u800C\u4E0D\u8981\u8BFB\u51FA technical \u5B57\u7B26\u3002\u4F8B\u5982\uFF0C\u5C06\u300C\u554A\u54C8\u554A\u300D\u6539\u4E3A\u300C\u554A\u2026\u2026\u54C8\u554A\u2026\u2026\u300D\u3002
4. \u7EDD\u5BF9\u4E0D\u8981\u6DFB\u52A0\u4EFB\u4F55\u4F60\u81EA\u5DF1\u7684\u65C1\u767D\u3001\u5F15\u5BFC\u8BED\u3001\u6CE8\u91CA\u6216\u5143\u6570\u636E\u3002\u76F4\u63A5\u8F93\u51FA\u9884\u5904\u7406\u540E\u7684\u3001\u80FD\u88ABTTS\u5B8C\u7F8E\u6717\u8BFB\u7684\u7EAF\u6587\u672C\u5185\u5BB9\u3002

\u8BF7\u5904\u7406\u4EE5\u4E0B\u6587\u672C\uFF1A
${text}`;
      const cleanResponse = await getGeminiClient().models.generateContent({
        model: "gemini-3.5-flash",
        contents: preprocessPrompt,
        config: {
          temperature: 0.3
        }
      });
      cleanedText = cleanResponse.text || text;
    } else {
      cleanedText = text.replace(/[*_#`~>\[\]()]/g, "").replace(/\s+/g, " ").trim();
    }
    if (!cleanedText.trim()) {
      cleanedText = "\u6B63\u5728\u9605\u8BFB\u4E13\u680F\u3002";
    }
    let styleDirection = "";
    if (selectedToneStyle === "whispering") {
      styleDirection = "Say in a slow, soft, whispering, breathy, and highly emotional sensual voice, pausing realistically to gasp and breathe where ellipses and commas are: ";
    } else if (selectedToneStyle === "emotional") {
      styleDirection = "Say in a warm, gentle, and deeply sincere emotional tone: ";
    } else if (selectedToneStyle === "passionate") {
      styleDirection = "Say in an intense, passionate, and highly expressive dramatic voice: ";
    } else {
      styleDirection = "Say in a calm, clear, and steady storytelling voice: ";
    }
    const ttsPrompt = `${styleDirection}${cleanedText}`;
    const ttsResponse = await getGeminiClient().models.generateContent({
      model: "gemini-3.1-flash-tts-preview",
      contents: [{ parts: [{ text: ttsPrompt }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: selectedVoice }
          }
        }
      }
    });
    const base64Audio = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      return res.status(500).json({ error: "Gemini \u8BED\u97F3\u751F\u6210\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
    }
    res.json({
      audio: base64Audio,
      cleanedText
    });
  } catch (error) {
    console.error("TTS Generation Error:", error);
    res.status(500).json({ error: error.message || "\u8BED\u97F3\u5408\u6210\u5904\u7406\u5931\u8D25\u3002" });
  }
});
app.post("/api/ai/polish-selection", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u6682\u65F6\u65E0\u6CD5\u542F\u7528 AI \u6DA6\u8272\u3002" });
    }
    const {
      selectedText,
      fullContent = "",
      title = "",
      seriesTitle = "",
      beforeContext = "",
      afterContext = "",
      direction = ""
    } = req.body ?? {};
    if (typeof selectedText !== "string" || !selectedText.trim()) {
      return res.status(400).json({ error: "\u8BF7\u5148\u5728\u6B63\u6587\u4E2D\u9009\u4E2D\u9700\u8981\u6DA6\u8272\u7684\u8BCD\u53E5\u3002" });
    }
    const cleanSelected = selectedText.trim();
    if (cleanSelected.length > 1500) {
      return res.status(400).json({ error: "\u5355\u6B21\u9009\u4E2D\u6DA6\u8272\u7684\u5B57\u6570\u4E0D\u80FD\u8D85\u8FC7 1500 \u5B57\uFF0C\u8BF7\u5206\u6BB5\u9009\u4E2D\u3002" });
    }
    const safeFullContent = typeof fullContent === "string" ? fullContent.slice(0, 3e4) : "";
    const safeTitle = typeof title === "string" ? title.slice(0, 200) : "";
    const safeSeriesTitle = typeof seriesTitle === "string" ? seriesTitle.slice(0, 120) : "";
    const safeBefore = typeof beforeContext === "string" ? beforeContext.slice(-400) : "";
    const safeAfter = typeof afterContext === "string" ? afterContext.slice(0, 400) : "";
    const safeDirection = typeof direction === "string" ? direction.trim().slice(0, 300) : "";
    const prompt = `\u4F60\u662F\u4E00\u4F4D\u6587\u5B57\u529F\u5E95\u6DF1\u539A\u7684\u534E\u6587\u6587\u5B66\u7F16\u8F91\u4E0E\u540C\u4EBA\u5C0F\u8BF4\u4E13\u680F\u4E3B\u7F16\u3002\u8BF7\u5148\u5B8C\u6574\u901A\u8BFB\u4F5C\u8005\u7684\u6574\u7BC7\u6587\u7AE0\uFF0C\u51C6\u786E\u628A\u63E1\u884C\u6587\u8BED\u5883\u3001\u4EBA\u79F0\u89C6\u89D2\u3001\u60C5\u611F\u5F20\u529B\u4E0E\u4FEE\u8F9E\u4E60\u60EF\uFF0C\u518D\u5BF9\u4F5C\u8005\u3010\u7CBE\u51C6\u9009\u4E2D\u7684\u8BCD\u53E5\u3011\u63D0\u4F9B 3 \u4E2A\u53EF\u76F4\u63A5\u65E0\u7F1D\u66FF\u6362\u539F\u9009\u533A\u7684\u6DA6\u8272\u5EFA\u8BAE\u3002

\u3010\u6240\u5C5E\u7CFB\u5217\u3011\uFF1A${safeSeriesTitle ? `\u300A${safeSeriesTitle}\u300B` : "\u72EC\u7ACB\u5355\u7BC7"}
\u3010\u5F53\u524D\u6587\u7AE0\u6807\u9898\u3011\uFF1A${safeTitle || "\u6682\u672A\u62DF\u5B9A"}
\u3010\u4F5C\u8005\u989D\u5916\u504F\u597D\u3011\uFF1A${safeDirection || "\u4FDD\u6301\u539F\u4F5C\u4EBA\u8BBE\u4E0E\u53D9\u4E8B\u8282\u594F\uFF0C\u5728\u81EA\u7136\u7EC6\u817B\u4E2D\u63D0\u5347\u8868\u8FBE\u8D28\u611F\uFF0C\u4E0D\u5806\u780C\u8F9E\u85FB\u3001\u4E0D\u5E26AI\u7FFB\u8BD1\u8154"}

\u3010\u5B8C\u6574\u6587\u7AE0\u6B63\u6587\u53C2\u8003\u3011\uFF1A
"""
${safeFullContent || cleanSelected}
"""

\u3010\u9009\u4E2D\u8BCD\u53E5\u6240\u5728\u5C40\u90E8\u8BED\u5883\u3011\uFF1A
\u524D\u6587\u7D27\u90BB\uFF1A${safeBefore || "\uFF08\u6BB5\u9996\uFF09"}
>>>\u3010\u9700\u8981\u6DA6\u8272\u7684\u9009\u4E2D\u539F\u6587\u3011\uFF1A${cleanSelected}<<<
\u540E\u6587\u7D27\u90BB\uFF1A${safeAfter || "\uFF08\u6BB5\u5C3E\uFF09"}

\u4E25\u683C\u8981\u6C42\uFF1A
1. \u8FD4\u56DE\u7684 replacement \u5FC5\u987B\u80FD\u591F**\u76F4\u63A5\u66FF\u6362**\u300C>>>\u3010\u9700\u8981\u6DA6\u8272\u7684\u9009\u4E2D\u539F\u6587\u3011<<<\u300D\uFF0C\u4E0E\u524D\u6587\u7D27\u90BB\u548C\u540E\u6587\u7D27\u90BB\u5929\u7136\u8854\u63A5\uFF0C\u5207\u5FCC\u91CD\u590D\u524D\u6587\u6216\u540E\u6587\u5DF2\u7ECF\u51FA\u73B0\u7684\u5B57\u8BCD\uFF0C\u4E5F\u4E0D\u8981\u9644\u5E26\u5F15\u53F7\u3001\u62EC\u53F7\u6216\u89E3\u91CA\u3002
2. \u4E09\u6761\u5EFA\u8BAE\u5E94\u4F53\u73B0\u4E0D\u540C\u4F46\u90FD\u8D34\u5408\u5168\u6587\u6587\u98CE\u7684\u601D\u8DEF\uFF08\u4F8B\u5982\uFF1A\u4E00\u6761\u8D34\u8FD1\u539F\u610F\u5FAE\u8C03\u5F97\u66F4\u59A5\u5E16\u81EA\u7136\uFF0C\u4E00\u6761\u5F3A\u5316\u52A8\u4F5C/\u795E\u6001/\u6C1B\u56F4\u7EC6\u8282\u6216\u6587\u5B57\u51DD\u7EC3\u5EA6\uFF0C\u4E00\u6761\u5BCC\u6709\u6587\u5B66\u610F\u8C61\u4E0E\u60C5\u7EEA\u4F59\u97F5\uFF09\uFF0C\u907F\u514D\u5343\u7BC7\u4E00\u5F8B\u3002
3. \u5982\u679C\u9009\u4E2D\u6587\u672C\u4EC5\u662F\u5355\u4E2A\u8BCD\u3001\u77ED\u8BED\u6216\u534A\u53E5\uFF0Creplacement \u4E5F\u8BF7\u4FDD\u6301\u76F8\u5E94\u4F53\u91CF\u6216\u53E5\u5F0F\u534F\u8C03\uFF0C\u5207\u52FF\u65E0\u6545\u6269\u5199\u6210\u6574\u6BB5\u3002`;
    const response = await getGeminiClient().models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: import_genai2.Type.OBJECT,
          properties: {
            suggestions: {
              type: import_genai2.Type.ARRAY,
              items: {
                type: import_genai2.Type.OBJECT,
                properties: {
                  replacement: { type: import_genai2.Type.STRING },
                  styleTag: { type: import_genai2.Type.STRING },
                  reason: { type: import_genai2.Type.STRING }
                },
                required: ["replacement", "styleTag", "reason"]
              }
            }
          },
          required: ["suggestions"]
        }
      }
    });
    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: "AI \u672A\u8FD4\u56DE\u6709\u6548\u6DA6\u8272\u7ED3\u679C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
    }
    const parsed = JSON.parse(rawText);
    const suggestions = Array.isArray(parsed?.suggestions) ? parsed.suggestions.filter((item) => item && typeof item.replacement === "string" && item.replacement.trim()).slice(0, 4) : [];
    if (suggestions.length === 0) {
      return res.status(502).json({ error: "\u672A\u80FD\u89E3\u6790\u51FA\u53EF\u7528\u7684\u6DA6\u8272\u5EFA\u8BAE\uFF0C\u8BF7\u91CD\u8BD5\u3002" });
    }
    res.json({ suggestions });
  } catch (error) {
    console.error("AI Polish Selection Error:", error);
    res.status(500).json({ error: error?.message || "AI \u8BCD\u53E5\u6DA6\u8272\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
  }
});
app.post("/api/ai/polish-title", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u6682\u65F6\u65E0\u6CD5\u542F\u7528 AI \u6807\u9898\u6DA6\u8272\u3002" });
    }
    const {
      currentTitle = "",
      content = "",
      seriesTitle = "",
      seriesDescription = "",
      seriesOrder = null,
      previousTitles = [],
      direction = ""
    } = req.body ?? {};
    const safeTitle = typeof currentTitle === "string" ? currentTitle.trim().slice(0, 200) : "";
    const safeContent = typeof content === "string" ? content.trim().slice(0, 24e3) : "";
    const safeSeriesTitle = typeof seriesTitle === "string" ? seriesTitle.trim().slice(0, 120) : "";
    const safeSeriesDesc = typeof seriesDescription === "string" ? seriesDescription.trim().slice(0, 600) : "";
    const safeOrder = typeof seriesOrder === "number" && Number.isFinite(seriesOrder) ? seriesOrder : null;
    const safePrevTitles = Array.isArray(previousTitles) ? previousTitles.filter((t) => typeof t === "string" && t.trim().length > 0).slice(0, 30).map((t) => t.trim().slice(0, 120)) : [];
    const safeDirection = typeof direction === "string" ? direction.trim().slice(0, 300) : "";
    if (!safeTitle && !safeContent && !safeSeriesTitle) {
      return res.status(400).json({ error: "\u8BF7\u81F3\u5C11\u586B\u5199\u6587\u7AE0\u6B63\u6587\u3001\u539F\u6807\u9898\u6216\u9009\u62E9\u6240\u5C5E\u7CFB\u5217\uFF0C\u518D\u8BA9 AI \u6DA6\u8272\u6807\u9898\u3002" });
    }
    const prevChaptersBlock = safePrevTitles.length > 0 ? safePrevTitles.map((t, i) => `  - ${t}`).join("\n") : "  \uFF08\u5F53\u524D\u5C1A\u65E0\u5DF2\u5173\u8054\u7684\u540C\u7CFB\u5217\u5386\u53F2\u7AE0\u8282\u6807\u9898\uFF09";
    const prompt = `\u4F60\u662F\u4E00\u4F4D\u64C5\u957F\u4E2D\u6587\u5C0F\u8BF4\u3001\u6563\u6587\u4E0E\u540C\u4EBA\u4E13\u680F\u547D\u540D\u7684\u8D44\u6DF1\u6587\u5B66\u7F16\u8F91\u3002\u8BF7\u5148\u4ED4\u7EC6\u9605\u8BFB\u8BE5\u4F5C\u54C1\u7684\u3010\u7CFB\u5217\u8FDE\u8F7D\u80CC\u666F\u4E0E\u540C\u7CFB\u5217\u8FC7\u5F80\u6807\u9898\u3011\uFF0C\u518D\u5B8C\u6574\u9605\u8BFB\u3010\u5F53\u524D\u6587\u7AE0\u6B63\u6587\u3011\u4E0E\u3010\u4F5C\u8005\u5F53\u524D\u6682\u5B9A\u6807\u9898\u3011\uFF0C\u4E3A\u672C\u7BC7\u521B\u4F5C\u6216\u6DA6\u8272 4 \u4E2A\u8D34\u5207\u52A8\u4EBA\u7684\u6587\u7AE0\u6807\u9898\u4F9B\u4F5C\u8005\u6311\u9009\u3002

\u3010\u8FDE\u8F7D\u7CFB\u5217\u4FE1\u606F\u3011\uFF1A
- \u7CFB\u5217\u540D\u79F0\uFF1A${safeSeriesTitle ? `\u300A${safeSeriesTitle}\u300B` : "\u72EC\u7ACB\u5355\u7BC7\uFF08\u672A\u5173\u8054\u7CFB\u5217\uFF09"}
- \u7CFB\u5217\u7B80\u4ECB\uFF1A${safeSeriesDesc || "\u6682\u65E0"}
- \u672C\u7BC7\u9884\u8BBE\u5E8F\u53F7\uFF1A${safeSeriesTitle && safeOrder ? `\u7B2C ${safeOrder} \u7BC7` : "\u672A\u6307\u5B9A"}
- \u540C\u7CFB\u5217\u5DF2\u6709\u7AE0\u8282\u6807\u9898\u53C2\u8003\uFF1A
${prevChaptersBlock}

\u3010\u4F5C\u8005\u5F53\u524D\u6807\u9898\u3011\uFF1A${safeTitle || "\uFF08\u5C1A\u672A\u62DF\u5B9A\uFF0C\u8BF7\u6839\u636E\u5185\u5BB9\u4E0E\u7CFB\u5217\u57FA\u8C03\u76F4\u63A5\u62DF\u9898\uFF09"}
\u3010\u4F5C\u8005\u8865\u5145\u65B9\u5411\u3011\uFF1A${safeDirection || "\u517C\u987E\u7CFB\u5217\u683C\u8C03\u7EDF\u4E00\u4E0E\u672C\u7BC7\u72EC\u7279\u8FA8\u8BC6\u5EA6\uFF0C\u62D2\u7EDD\u4FD7\u5957\u7F51\u6587\u53E3\u6C34\u611F\uFF0C\u4E0D\u8981\u81EA\u5E26\u300A\u300B\u4E66\u540D\u53F7"}

\u3010\u5F53\u524D\u6587\u7AE0\u6B63\u6587\u3011\uFF1A
"""
${safeContent || "\uFF08\u6B63\u6587\u5C1A\u672A\u5C55\u5F00\uFF0C\u8BF7\u7ED3\u5408\u7CFB\u5217\u8BBE\u5B9A\u4E0E\u539F\u6807\u9898\u6784\u601D\uFF09"}
"""

\u8981\u6C42\uFF1A
1. \u82E5\u6587\u7AE0\u5C5E\u4E8E\u67D0\u4E2A\u7CFB\u5217\u4E14\u5B58\u5728\u8FC7\u5F80\u6807\u9898\uFF0C\u81F3\u5C11\u4FDD\u7559 1-2 \u4E2A\u5728\u5B57\u6570\u8282\u594F\u3001\u610F\u8C61\u6216\u53E5\u5F0F\u4E0A\u4E0E\u7CFB\u5217\u524D\u4F5C\u9AD8\u5EA6\u547C\u5E94\u7684\u6807\u9898\u65B9\u6848\uFF1B\u5176\u4F59\u53EF\u8986\u76D6\u300C\u51DD\u7EC3\u76F4\u767D\u300D\u3001\u300C\u8BD7\u610F\u542B\u84C4\u300D\u3001\u300C\u5267\u60C5\u5F20\u529B\u300D\u7B49\u4E0D\u540C\u53D6\u5411\u3002
2. \u6BCF\u4E2A\u6807\u9898\u5EFA\u8BAE\u5E72\u51C0\u5229\u843D\uFF0C\u4E0D\u8981\u5916\u52A0\u4E66\u540D\u53F7\u300A\u300B\u6216\u5E8F\u53F7\u524D\u7F00\uFF08\u9664\u975E\u7CFB\u5217\u8FC7\u5F80\u6807\u9898\u672C\u8EAB\u4E60\u60EF\u5E26\u7AE0\u8282\u5F0F\u683C\u5F0F\u4E14\u5341\u5206\u81EA\u7136\uFF09\u3002
3. \u6BCF\u6761\u7ED9\u51FA\u7B80\u77ED\u7684 styleTag\uFF08\u5982\uFF1A\u5EF6\u7EED\u7CFB\u5217\u97F5\u5473 / \u8BD7\u610F\u7559\u767D / \u60C5\u7EEA\u5F20\u529B / \u51DD\u7EC3\u5207\u9898\uFF09\u53CA 1 \u53E5\u7CBE\u51C6\u7684\u547D\u540D\u7406\u7531 reason\u3002`;
    const response = await getGeminiClient().models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: import_genai2.Type.OBJECT,
          properties: {
            suggestions: {
              type: import_genai2.Type.ARRAY,
              items: {
                type: import_genai2.Type.OBJECT,
                properties: {
                  title: { type: import_genai2.Type.STRING },
                  styleTag: { type: import_genai2.Type.STRING },
                  reason: { type: import_genai2.Type.STRING }
                },
                required: ["title", "styleTag", "reason"]
              }
            }
          },
          required: ["suggestions"]
        }
      }
    });
    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: "AI \u672A\u8FD4\u56DE\u6709\u6548\u6807\u9898\u5EFA\u8BAE\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
    }
    const parsed = JSON.parse(rawText);
    const suggestions = Array.isArray(parsed?.suggestions) ? parsed.suggestions.filter((item) => item && typeof item.title === "string" && item.title.trim()).slice(0, 5) : [];
    if (suggestions.length === 0) {
      return res.status(502).json({ error: "\u672A\u80FD\u89E3\u6790\u51FA\u53EF\u7528\u7684\u6807\u9898\u5EFA\u8BAE\uFF0C\u8BF7\u91CD\u8BD5\u3002" });
    }
    res.json({ suggestions });
  } catch (error) {
    console.error("AI Polish Title Error:", error);
    res.status(500).json({ error: error?.message || "AI \u6807\u9898\u6DA6\u8272\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
  }
});
app.post("/api/changelog/summarize", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "\u670D\u52A1\u7AEF\u5C1A\u672A\u914D\u7F6E GEMINI_API_KEY\uFF0C\u5F53\u524D\u4EE5\u539F\u59CB\u66F4\u65B0\u8BB0\u5F55\u5C55\u793A\u3002"
      });
    }
    const batches = sanitizeChangelogBatches(req.body?.batches);
    if (batches.length === 0) {
      return res.status(400).json({ error: "\u7F3A\u5C11\u53EF\u8F6C\u6362\u7684\u7248\u672C\u66F4\u65B0\u8BB0\u5F55\u3002" });
    }
    const result = await summarizeChangelogWithFallback(process.env.GEMINI_API_KEY, batches);
    return res.json(result);
  } catch (error) {
    console.error("AI Changelog Summarize Error:", error);
    return res.status(502).json({
      error: error?.message || "AI \u8F6C\u6362\u66F4\u65B0\u65E5\u5FD7\u6682\u65F6\u4E0D\u53EF\u7528\uFF0C\u5DF2\u81EA\u52A8\u5207\u6362\u4E3A\u539F\u59CB\u66F4\u65B0\u8BB0\u5F55\u3002"
    });
  }
});
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API \u63A5\u53E3\u4E0D\u5B58\u5728\u6216\u540E\u7AEF\u5C1A\u672A\u66F4\u65B0\u3002" });
});
app.use("/api", (err, req, res, _next) => {
  setApiCorsHeaders(req, res);
  console.error("Express API Error:", err);
  res.status(err?.status || 500).json({
    error: err?.message || "\u670D\u52A1\u7AEF\u63A5\u53E3\u5904\u7406\u5F02\u5E38\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002"
  });
});
async function setupVite(httpServer2) {
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.K_SERVICE);
  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === "true";
    console.log(
      `Starting server in DEVELOPMENT mode with Vite Middleware (HMR ${hmrDisabled ? "disabled" : "enabled"})...`
    );
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer2 }
      },
      appType: "spa"
    });
    if (hmrDisabled) {
      app.get("/@vite/client", async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest("/@vite/client");
          if (transformed?.code) {
            const startMarker = "const transport = normalizeModuleRunnerTransport(";
            const endMarker = "let willUnload = false;";
            const startIdx = transformed.code.indexOf(startMarker);
            const endIdx = transformed.code.indexOf(endMarker);
            let patched = transformed.code;
            if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
              const noopTransport = "const transport = normalizeModuleRunnerTransport({\n  async connect() {},\n  async disconnect() {},\n  send() {},\n});\n";
              patched = transformed.code.slice(0, startIdx) + noopTransport + transformed.code.slice(endIdx);
            }
            res.status(200).type("application/javascript; charset=utf-8").send(patched);
            return;
          }
        } catch {
        }
        next();
      });
    }
    app.use(vite.middlewares);
  } else {
    console.log("Starting server in PRODUCTION mode serving built assets...");
    const distPath = import_path.default.join(process.cwd(), "dist");
    app.use(import_express.default.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("version.json") || filePath.endsWith("sw.js") || filePath.endsWith("manifest.webmanifest")) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        }
      }
    }));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API \u63A5\u53E3\u4E0D\u5B58\u5728\u3002" });
      }
      res.sendFile(import_path.default.join(distPath, "index.html"));
    });
  }
}
var httpServer = import_node_http.default.createServer(app);
setupVite(httpServer).then(() => {
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`[Full-Stack Server] Server running at http://0.0.0.0:${PORT}`);
  });
}).catch((err) => {
  console.error("[Full-Stack Server] Fatal startup error:", err);
  process.exit(1);
});
//# sourceMappingURL=server.cjs.map
