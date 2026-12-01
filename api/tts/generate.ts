import { GoogleGenAI } from "@google/genai";
import { applyApiCors, parseRequestBody, setApiCorsHeaders, type ApiRequest, type ApiResponse } from "../_cors";

const ALLOWED_VOICES = new Set(["Zephyr", "Puck", "Charon", "Kore", "Fenrir"]);
const ALLOWED_TONE_STYLES = new Set(["calm", "emotional", "passionate", "whispering"]);

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (applyApiCors(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader?.("Allow", "POST, OPTIONS");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: "服务端尚未配置 GEMINI_API_KEY，暂时无法启用 AI 语音朗读。" });
    }

    const body = parseRequestBody(req.body);
    const { text, voice, toneStyle, enableGaspEnhancement } = body;

    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "输入文本无效或为空" });
    }

    const boundedText = text.trim().slice(0, 6000);
    const selectedVoice = typeof voice === "string" && ALLOWED_VOICES.has(voice) ? voice : "Zephyr";
    const selectedToneStyle = typeof toneStyle === "string" && ALLOWED_TONE_STYLES.has(toneStyle) ? toneStyle : "calm";
    const useGaspEnhancement = Boolean(enableGaspEnhancement);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    let cleanedText = boundedText;

    if (useGaspEnhancement) {
      const preprocessPrompt = `你是一个高级有声书剧本编辑，专门对同人小说、情感故事、或小说文本进行预处理，以让语音合成系统(TTS)朗读出极致逼真、自然且极具情绪感染力的效果。
当前要朗读的文本可能包含括号、奇怪排版标记，以及可能表示娇喘、叹息、呼吸的象声词（如「啊……哈啊……」、「唔、唔嗯……」、「呼……」）。

你的任务是对文本进行智能预处理，遵循以下准则：
1. 绝对保留并提炼原文本中的情绪波动，将不规范的喘息、叹息符号转化为适合TTS朗读的自然停顿与语调。
2. 将无法朗读的奇怪符号（如「♥」、「~」、「★」、「◆」、「*」、多余的空行或括号）彻底移除或转化为自然的语音停顿（用逗号或省略号「...」）。
3. 如果文本包含明显带有情绪的词汇，通过合理添加中文标点符号（例如「、」、「……」）来微调语速，引导TTS生成微小、感性的停顿，使其听起来像自然的呼吸，而不要读出 technical 字符。例如，将「啊哈啊」改为「啊……哈啊……」。
4. 绝对不要添加任何你自己的旁白、引导语、注释或元数据。直接输出预处理后的、能被TTS完美朗读的纯文本内容。

请处理以下文本：
${boundedText}`;

      const cleanResponse = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: preprocessPrompt,
        config: {
          temperature: 0.3,
        },
      });
      cleanedText = cleanResponse.text || boundedText;
    } else {
      cleanedText = boundedText
        .replace(/[*_#`~>\[\]()]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    if (!cleanedText.trim()) {
      cleanedText = "正在阅读专栏。";
    }

    let styleDirection = "";
    if (selectedToneStyle === "whispering") {
      styleDirection =
        "Say in a slow, soft, whispering, breathy, and highly emotional sensual voice, pausing realistically to gasp and breathe where ellipses and commas are: ";
    } else if (selectedToneStyle === "emotional") {
      styleDirection = "Say in a warm, gentle, and deeply sincere emotional tone: ";
    } else if (selectedToneStyle === "passionate") {
      styleDirection = "Say in an intense, passionate, and highly expressive dramatic voice: ";
    } else {
      styleDirection = "Say in a calm, clear, and steady storytelling voice: ";
    }

    const ttsPrompt = `${styleDirection}${cleanedText}`;

    const ttsResponse = await ai.models.generateContent({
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
      return res.status(502).json({ error: "Gemini 语音生成失败，请稍后重试。" });
    }

    return res.status(200).json({
      audio: base64Audio,
      cleanedText,
    });
  } catch (error: any) {
    setApiCorsHeaders(req, res);
    console.error("Vercel TTS Generation Error:", error);
    return res.status(500).json({ error: error?.message || "语音合成处理失败。" });
  }
}
