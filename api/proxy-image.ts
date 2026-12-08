import {
  applyApiCors,
  parseRequestBody,
  setApiCorsHeaders,
  type ApiRequest,
  type ApiResponse,
} from "./_cors";
import { ImageProxyError, proxyRemoteImageToDataUrl } from "./_imageProxy";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (applyApiCors(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader?.("Allow", "POST, OPTIONS");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const body = parseRequestBody(req.body);
    const url = typeof body.url === "string" ? body.url.trim() : "";
    if (!url) {
      return res.status(400).json({ error: "缺少图片地址参数 url" });
    }

    const result = await proxyRemoteImageToDataUrl(url);
    return res.status(200).json(result);
  } catch (error: any) {
    setApiCorsHeaders(req, res);
    if (error instanceof ImageProxyError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Vercel Image Proxy Error:", error);
    return res.status(502).json({
      error: error?.message || "代理拉取远程图片失败，请稍后重试。",
    });
  }
}
