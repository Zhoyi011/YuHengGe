import { GoogleGenAI, Type } from "@google/genai";
import { applyApiCors, parseRequestBody, setApiCorsHeaders, type ApiRequest, type ApiResponse } from "../_cors";
import { generateContentWithModelDegradation } from "../_geminiFallback";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (applyApiCors(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader?.("Allow", "POST, OPTIONS");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 标题润色。" });
    }

    const body = parseRequestBody(req.body);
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
      return res.status(400).json({ error: "请至少填写文章正文、原标题或选择所属系列，再让 AI 润色标题。" });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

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

    const { response, modelUsed } = await generateContentWithModelDegradation(ai, {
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

    return res.status(200).json({ suggestions, modelUsed });
  } catch (error: any) {
    setApiCorsHeaders(req, res);
    console.error("Vercel AI Polish Title Error:", error);
    return res.status(500).json({ error: error?.message || "AI 标题润色失败，请稍后重试。" });
  }
}
