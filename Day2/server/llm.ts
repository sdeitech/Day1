// The only file that talks to an AI provider. Two jobs:
//   structured(): fill a JSON schema from text (every provider's native "structured output" mode)
//   transcribe(): speech to text for uploaded or recorded audio (Gemini or OpenAI)
import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { toFile } from "openai";
import { GoogleGenAI } from "@google/genai";
import { ANTHROPIC_MODEL, GEMINI_MODEL, OPENAI_MODEL, OPENAI_TRANSCRIBE_MODEL, PROVIDER, geminiApiKey } from "./config.js";

export interface StructuredRequest {
  /** Short name for the schema, e.g. "medical_record". */
  name: string;
  system: string;
  user: string;
  schema: Record<string, unknown>;
}

let gemini: GoogleGenAI | undefined;
let openai: OpenAI | undefined;
let anthropic: Anthropic | undefined;

const getGemini = () =>
  (gemini ??= new GoogleGenAI({
    apiKey: geminiApiKey(),
    apiVersion: "v1beta", // where the "-latest" aliases and JSON-schema output live
    // Retry only "busy" errors. An exhausted quota (429) won't recover in seconds, so it is reported right away.
    httpOptions: { retryOptions: { attempts: 4, initialDelay: 2, maxDelay: 20, httpStatusCodes: [408, 500, 502, 503, 504] } },
  }));
const getOpenAI = () => (openai ??= new OpenAI());
const getAnthropic = () => (anthropic ??= new Anthropic());

function parseJson(text: string | undefined): unknown {
  if (!text) throw new Error("The AI returned an empty answer. Try again.");
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error("The AI's answer wasn't valid JSON. Try again.");
  }
}

/** Asks the configured AI to fill `schema` and returns the parsed JSON. */
export async function structured(req: StructuredRequest): Promise<unknown> {
  if (PROVIDER === "gemini") {
    const res = await getGemini().models.generateContent({
      model: GEMINI_MODEL,
      contents: req.user,
      config: {
        systemInstruction: req.system,
        responseMimeType: "application/json",
        responseJsonSchema: req.schema,
        temperature: 0,
      },
    });
    return parseJson(res.text);
  }

  if (PROVIDER === "openai") {
    const res = await getOpenAI().responses.create({
      model: OPENAI_MODEL,
      instructions: req.system,
      input: req.user,
      text: { format: { type: "json_schema", name: req.name, schema: req.schema, strict: true } },
    });
    return parseJson(res.output_text);
  }

  // Claude: a forced tool call whose input is exactly the schema.
  const res = await getAnthropic().messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 8000,
    system: req.system,
    messages: [{ role: "user", content: req.user }],
    tools: [{ name: req.name, description: "Save the extracted record.", input_schema: req.schema as Anthropic.Tool.InputSchema }],
    tool_choice: { type: "tool", name: req.name },
  });
  const call = res.content.find((b) => b.type === "tool_use");
  if (!call || call.type !== "tool_use") throw new Error("Claude didn't return a record. Try again.");
  return call.input;
}

const LANG_NAMES: Record<string, string> = { en: "English", hi: "Hindi", mr: "Marathi", gu: "Gujarati", ta: "Tamil", te: "Telugu", bn: "Bengali", kn: "Kannada" };

export interface Transcript {
  text: string;
  /** Timed pieces, in seconds from the start of the recording (when the provider gives them). */
  segments?: { text: string; start: number; end: number }[];
}

/** Speech to text. `language` is a code like "en-IN" or "hi-IN" (a hint; mixed speech is fine). */
export async function transcribe(audio: Buffer, mimeType: string, language: string): Promise<Transcript> {
  const lang = language.split("-")[0]?.toLowerCase() || "en";
  if (PROVIDER === "gemini") {
    const res = await getGemini().models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data: audio.toString("base64") } },
            {
              text:
                `Transcribe this audio word for word. The speaker mostly uses ${LANG_NAMES[lang] ?? "English"} and may mix English and Indian languages. ` +
                "Write numbers, units, medicine names, PIN codes, phone numbers and emails the way they are normally written (e.g. '500 mg', '130/85', '110020'). " +
                "Split it into segments of one phrase or sentence each, with start and end times in seconds from the beginning of the audio. " +
                "If there is no speech, return no segments.",
            },
          ],
        },
      ],
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: {
            segments: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  start: { type: "number", description: "Start time in seconds." },
                  end: { type: "number", description: "End time in seconds." },
                  text: { type: "string", description: "Exactly what was said in this segment." },
                },
                required: ["start", "end", "text"],
              },
            },
          },
          required: ["segments"],
        },
      },
    });
    const segments = ((parseJson(res.text) as { segments?: { text: string; start: number; end: number }[] }).segments ?? [])
      .map((s) => ({ text: String(s.text ?? "").trim(), start: Number(s.start) || 0, end: Number(s.end) || 0 }))
      .filter((s) => s.text);
    return { text: segments.map((s) => s.text).join(" "), segments };
  }
  if (PROVIDER === "openai") {
    const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") || mimeType.includes("m4a") ? "m4a" : mimeType.includes("mpeg") || mimeType.includes("mp3") ? "mp3" : mimeType.includes("ogg") ? "ogg" : "webm";
    const res = await getOpenAI().audio.transcriptions.create({
      file: await toFile(audio, `audio.${ext}`, { type: mimeType }),
      model: OPENAI_TRANSCRIBE_MODEL,
      language: lang,
    });
    return { text: res.text.trim() };
  }
  throw new Error("Audio transcription needs Gemini or OpenAI (Claude has no audio input). Use the microphone button for live dictation, or switch LLM_PROVIDER.");
}
