import express from "express";
import http from "node:http";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import { applyApiCors, setApiCorsHeaders } from "./api/_cors";
import { sanitizeChangelogBatches, summarizeChangelogWithFallback } from "./api/_changelogAi";
import { generateContentWithModelDegradation } from "./api/_geminiFallback";
import { ImageProxyError, proxyRemoteImageToDataUrl } from "./api/_imageProxy";

dotenv.config();

function getCliArg(flag: string, shortFlag?: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag || (shortFlag && arg === shortFlag)) {
      const next = args[i + 1];
      if (next && !next.startsWith("-")) return next;
    } else if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

const cliPortRaw = getCliArg("--port", "-p");
const parsedCliPort = cliPortRaw ? Number(cliPortRaw) : NaN;
const parsedEnvPort = process.env.PORT ? Number(process.env.PORT) : NaN;
const PORT = Number.isFinite(parsedCliPort) && parsedCliPort > 0
  ? parsedCliPort
  : Number.isFinite(parsedEnvPort) && parsedEnvPort > 0
    ? parsedEnvPort
    : 3000;
const HOST = getCliArg("--host", "-H") || process.env.HOST || "0.0.0.0";

// Initialize Express
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use("/api", (req, res, next) => {
  if (applyApiCors(req, res)) return;
  next();
});
app.get("/api/health", (_req, res) => {
  res.status(200).json({ ok: true });
});

let cachedAi: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAi;
}

// AI Customer Service Chat API Endpoint
app.post("/api/customer-service/chat", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用智能客服。" });
    }
    const { messages } = req.body;
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Invalid messages array" });
    }

    const systemPrompt = `你是一个专门为《私密阅读专栏》平台提供用户服务的AI智能助手（智能在线客服）。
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

    // Map client messages format to @google/genai format
    // Contents can be array of objects or strings
    const contents = messages.map((m: any) => {
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      };
    });

    // Use 3-tier model degradation (3.5-flash-lite -> 3.6-flash -> 3.8-flash)
    const { response } = await generateContentWithModelDegradation(getGeminiClient(), {
      contents,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.7,
      },
    });

    const botText = response.text || "客服助手暂时无法回应，请重试或前往私信联系创办者。";
    res.json({ text: botText });
  } catch (error: any) {
    console.error("Gemini Customer Service API Error:", error);
    res.status(500).json({ error: "服务器智能客服处理失败，请稍后重试。" });
  }
});

// Intelligent Text-to-Speech API Endpoint with Gasp and Symbol Enhancement
app.post("/api/tts/generate", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 语音朗读。" });
    }
    const { text, voice, toneStyle, enableGaspEnhancement } = req.body;
    if (!text || typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "输入文本无效或为空" });
    }

    const selectedVoice = voice || "Zephyr"; // Puck, Charon, Kore, Fenrir, Zephyr
    const selectedToneStyle = toneStyle || "calm"; // calm, warm, emotional, whispering

    let cleanedText = text;

    // 1. Process text intelligently if gasp enhancement is requested
    if (enableGaspEnhancement) {
      const preprocessPrompt = `你是一个高级有声书剧本编辑，专门对同人小说、情感故事、或小说文本进行预处理，以让语音合成系统(TTS)朗读出极致逼真、自然且极具情绪感染力的效果。
当前要朗读的文本可能包含括号、奇怪排版标记，以及可能表示娇喘、叹息、呼吸的象声词（如「啊……哈啊……」、「唔、唔嗯……」、「呼……」）。

你的任务是对文本进行智能预处理，遵循以下准则：
1. 绝对保留并提炼原文本中的情绪波动，将不规范的喘息、叹息符号转化为适合TTS朗读的自然停顿与语调。
2. 将无法朗读的奇怪符号（如「♥」、「~」、「★」、「◆」、「*」、多余的空行或括号）彻底移除或转化为自然的语音停顿（用逗号或省略号「...」）。
3. 如果文本包含明显带有情绪的词汇，通过合理添加中文标点符号（例如「、」、「……」）来微调语速，引导TTS生成微小、感性的停顿，使其听起来像自然的呼吸，而不要读出 technical 字符。例如，将「啊哈啊」改为「啊……哈啊……」。
4. 绝对不要添加任何你自己的旁白、引导语、注释或元数据。直接输出预处理后的、能被TTS完美朗读的纯文本内容。

请处理以下文本：
${text}`;

      const { response: cleanResponse } = await generateContentWithModelDegradation(getGeminiClient(), {
        contents: preprocessPrompt,
        config: {
          temperature: 0.3,
        },
      });
      cleanedText = cleanResponse.text || text;
    } else {
      // Basic cleaning (remove markdown syntax to prevent reading raw symbols)
      cleanedText = text
        .replace(/[*_#`~>\[\]()]/g, "") // Strip markdown characters
        .replace(/\s+/g, " ")
        .trim();
    }

    // Ensure we don't pass empty text
    if (!cleanedText.trim()) {
      cleanedText = "正在阅读专栏。";
    }

    // 2. Direct the voice style in the TTS prompt for generative audio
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

    // 3. Generate Speech Audio via gemini-3.1-flash-tts-preview
    const ttsResponse = await getGeminiClient().models.generateContent({
      model: "gemini-3.1-flash-tts-preview",
      contents: [{ parts: [{ text: ttsPrompt }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: selectedVoice },
          },
        },
      },
    });

    const base64Audio = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!base64Audio) {
      return res.status(500).json({ error: "Gemini 语音生成失败，请稍后重试。" });
    }

    res.json({
      audio: base64Audio,
      cleanedText: cleanedText
    });
  } catch (error: any) {
    console.error("TTS Generation Error:", error);
    res.status(500).json({ error: error.message || "语音合成处理失败。" });
  }
});

// AI Selected-Text Literary Polish Endpoint (reads full article context)
app.post("/api/ai/polish-selection", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 润色。" });
    }

    const {
      selectedText,
      fullContent = "",
      title = "",
      seriesTitle = "",
      beforeContext = "",
      afterContext = "",
      direction = "",
    } = req.body ?? {};

    if (typeof selectedText !== "string" || !selectedText.trim()) {
      return res.status(400).json({ error: "请先在正文中选中需要润色的词句。" });
    }

    const cleanSelected = selectedText.trim();
    if (cleanSelected.length > 1500) {
      return res.status(400).json({ error: "单次选中润色的字数不能超过 1500 字，请分段选中。" });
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

    const { response, modelUsed } = await generateContentWithModelDegradation(getGeminiClient(), {
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  replacement: { type: Type.STRING },
                  styleTag: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ["replacement", "styleTag", "reason"],
              },
            },
          },
          required: ["suggestions"],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: "AI 未返回有效润色结果，请稍后重试。" });
    }

    const parsed = JSON.parse(rawText);
    const suggestions = Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
          .filter((item: any) => item && typeof item.replacement === "string" && item.replacement.trim())
          .slice(0, 4)
      : [];

    if (suggestions.length === 0) {
      return res.status(502).json({ error: "未能解析出可用的润色建议，请重试。" });
    }

    res.json({ suggestions, modelUsed });
  } catch (error: any) {
    console.error("AI Polish Selection Error:", error);
    res.status(500).json({ error: error?.message || "AI 词句润色失败，请稍后重试。" });
  }
});

// AI Title Polish Endpoint (reads series context + previous chapter titles + full article)
app.post("/api/ai/polish-title", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 标题润色。" });
    }

    const {
      currentTitle = "",
      content = "",
      seriesTitle = "",
      seriesDescription = "",
      seriesOrder = null,
      previousTitles = [],
      direction = "",
    } = req.body ?? {};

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
      return res.status(400).json({ error: "请至少填写文章正文、原标题或选择所属系列，再让 AI 润色标题。" });
    }

    const prevChaptersBlock =
      safePrevTitles.length > 0
        ? safePrevTitles.map((t, i) => `  - ${t}`).join("\n")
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

    const { response, modelUsed } = await generateContentWithModelDegradation(getGeminiClient(), {
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  styleTag: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ["title", "styleTag", "reason"],
              },
            },
          },
          required: ["suggestions"],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return res.status(502).json({ error: "AI 未返回有效标题建议，请稍后重试。" });
    }

    const parsed = JSON.parse(rawText);
    const suggestions = Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
          .filter((item: any) => item && typeof item.title === "string" && item.title.trim())
          .slice(0, 5)
      : [];

    if (suggestions.length === 0) {
      return res.status(502).json({ error: "未能解析出可用的标题建议，请重试。" });
    }

    res.json({ suggestions, modelUsed });
  } catch (error: any) {
    console.error("AI Polish Title Error:", error);
    res.status(500).json({ error: error?.message || "AI 标题润色失败，请稍后重试。" });
  }
});

// AI Changelog Summarizer Endpoint (shares model fallback chain with Vercel)
app.post("/api/changelog/summarize", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: "服务端尚未配置 GEMINI_API_KEY，当前以原始更新记录展示。",
      });
    }

    const batches = sanitizeChangelogBatches(req.body?.batches);
    if (batches.length === 0) {
      return res.status(400).json({ error: "缺少可转换的版本更新记录。" });
    }

    const result = await summarizeChangelogWithFallback(process.env.GEMINI_API_KEY, batches);
    return res.json(result);
  } catch (error: any) {
    console.error("AI Changelog Summarize Error:", error);
    return res.status(502).json({
      error: error?.message || "AI 转换更新日志暂时不可用，已自动切换为原始更新记录。",
    });
  }
});

// SSRF-safe Remote Image Fetch Proxy (resolves third-party image CORS restrictions cleanly)
app.post("/api/proxy-image", async (req, res) => {
  try {
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!url) {
      return res.status(400).json({ error: "缺少图片地址参数 url" });
    }
    const result = await proxyRemoteImageToDataUrl(url);
    return res.status(200).json(result);
  } catch (error: any) {
    if (error instanceof ImageProxyError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Express Image Proxy Error:", error);
    return res.status(502).json({
      error: error?.message || "代理拉取远程图片失败，请稍后重试。",
    });
  }
});

// Ensure unknown /api/* requests return JSON instead of SPA index.html
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API 接口不存在或后端尚未更新。" });
});

// Ensure /api/* middleware errors (e.g., malformed JSON body) still return CORS headers + JSON
app.use("/api", (err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  setApiCorsHeaders(req, res);
  console.error("Express API Error:", err);
  res.status(err?.status || 500).json({
    error: err?.message || "服务端接口处理异常，请稍后重试。",
  });
});

// Configure Vite middleware for development or Static Serving for production
async function setupVite(httpServer: http.Server) {
  const kService = process.env.K_SERVICE || "";
  const isAiStudioDevPreview =
    process.env.NODE_ENV === "development" || kService.startsWith("ais-dev-");
  const isProd =
    !isAiStudioDevPreview &&
    (process.env.NODE_ENV === "production" ||
      Boolean(kService) ||
      Boolean(process.argv[1]?.endsWith("server.cjs")));

  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === "true";
    console.log(
      `Starting server in DEVELOPMENT mode with Vite Middleware (HMR ${hmrDisabled ? "disabled" : "enabled"})...`
    );

    // Self-destruct any previously registered PWA Service Worker on dev/preview origins
    // so browsers never serve stale cached index.html or old hashed JS chunks.
    app.get("/sw.js", (_req, res) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.type("application/javascript; charset=utf-8").send(
        `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url)))
  );
});`
      );
    });

    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: "spa",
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
              const noopTransport =
                "const transport = normalizeModuleRunnerTransport({\n" +
                "  async connect() {},\n" +
                "  async disconnect() {},\n" +
                "  send() {},\n" +
                "});\n";
              patched =
                transformed.code.slice(0, startIdx) +
                noopTransport +
                transformed.code.slice(endIdx);
            }
            res.status(200).type("application/javascript; charset=utf-8").send(patched);
            return;
          }
        } catch {
          // Fall back to default Vite middleware on error
        }
        next();
      });
    }

    app.use(vite.middlewares);
    return vite;
  } else {
    console.log("Starting server in PRODUCTION mode serving built assets...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith("index.html") ||
          filePath.endsWith("version.json") ||
          filePath.endsWith("sw.js") ||
          filePath.endsWith("manifest.webmanifest")
        ) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        }
      },
    }));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API 接口不存在。" });
      }
      if (
        req.path.startsWith("/assets/") ||
        /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|json|woff2?|webmanifest)$/i.test(req.path)
      ) {
        return res.status(404).send("Not Found");
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
    return null;
  }
}

const httpServer = http.createServer(app);

httpServer.on("error", (err) => {
  console.error("[Full-Stack Server] HTTP server error:", err);
  process.exit(1);
});

setupVite(httpServer)
  .then((viteServer) => {
    httpServer.listen(PORT, HOST, () => {
      console.log(`[Full-Stack Server] Server running at http://${HOST}:${PORT}`);
    });

    const shutdown = () => {
      Promise.resolve(viteServer?.close?.())
        .catch(() => {})
        .finally(() => {
          httpServer.close(() => process.exit(0));
          setTimeout(() => process.exit(0), 1500).unref();
        });
    };

    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  })
  .catch((err) => {
    console.error("[Full-Stack Server] Fatal startup error:", err);
    process.exit(1);
  });
