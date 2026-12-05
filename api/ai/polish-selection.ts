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
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 润色。" });
    }

    const body = parseRequestBody(req.body);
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

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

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

    return res.status(200).json({ suggestions, modelUsed });
  } catch (error: any) {
    setApiCorsHeaders(req, res);
    console.error("Vercel AI Polish Selection Error:", error);
    return res.status(500).json({ error: error?.message || "AI 词句润色失败，请稍后重试。" });
  }
}
