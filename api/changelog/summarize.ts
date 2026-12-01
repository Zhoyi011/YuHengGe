import { applyApiCors, parseRequestBody, setApiCorsHeaders, type ApiRequest, type ApiResponse } from "../_cors";
import { sanitizeChangelogBatches, summarizeChangelogWithFallback } from "../_changelogAi";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (applyApiCors(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader?.("Allow", "POST, OPTIONS");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: "服务端尚未配置 GEMINI_API_KEY，当前以原始更新记录展示。",
      });
    }

    const body = parseRequestBody(req.body);
    const batches = sanitizeChangelogBatches(body.batches);

    if (batches.length === 0) {
      return res.status(400).json({ error: "缺少可转换的版本更新记录。" });
    }

    const result = await summarizeChangelogWithFallback(apiKey, batches);
    return res.status(200).json(result);
  } catch (error: any) {
    setApiCorsHeaders(req, res);
    console.error("Vercel Changelog Summarize Error:", error);
    return res.status(502).json({
      error: error?.message || "AI 转换更新日志暂时不可用，已自动切换为原始更新记录。",
    });
  }
}
