// Google Gemini provider: function-calling loop with generateContent.
// We keep the full history ourselves and push the model's content back unchanged
// (it can carry thought signatures that Gemini needs on the next turn).
import { GoogleGenAI, ApiError } from "@google/genai";
import { toolDefs, runTool } from "../tools.js";

export const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
// Tried in order when the main model is overloaded (503) or out of free quota (429).
const fallbackModels = (process.env.GEMINI_FALLBACK_MODELS || "gemini-3.7-flash,gemini-3.5-flash,gemini-2.5-flash")
  .split(",").map((s) => s.trim()).filter((m) => m && m !== model);
let ai;
const getAI = () => (ai ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY.trim() }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = new Set([429, 500, 503, 504]);

// One generateContent call with retries: 2 quick retries on the same model, then the next model.
async function generate(request) {
  let lastErr;
  for (const m of [model, ...fallbackModels]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await getAI().models.generateContent({ ...request, model: m });
        if (m !== model) console.log(`[gemini] answered by fallback model ${m}`);
        return res;
      } catch (err) {
        lastErr = err;
        if (!(err instanceof ApiError) || !TRANSIENT.has(err.status)) throw err;
        if (err.status === 429) break;          // quota is per model: move on right away
        if (attempt < 2) await sleep(800 * (attempt + 1));
      }
    }
    console.log(`[gemini] ${m} unavailable (${lastErr.status}), trying next model`);
  }
  throw lastErr;
}

const functionDeclarations = toolDefs.map((t) => ({
  name: t.name,
  description: t.description,
  parametersJsonSchema: t.input_schema,
}));

export function newHistory() { return []; }

// Returns { reply, trace }. Mutates history only on success.
export async function runTurn(history, userText, { systemText, maxRounds }) {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw httpError("No GEMINI_API_KEY set. Add it to clinic-ai-booking/.env and restart the server.");
  }
  const contents = [...history, { role: "user", parts: [{ text: userText }] }];
  const trace = [];

  try {
    for (let round = 0; round <= maxRounds; round++) {
      const response = await generate({
        contents,
        config: {
          systemInstruction: systemText.replace("\n\n#DYNAMIC\n", "\n\n"),
          tools: [{ functionDeclarations }],
        },
      });

      const cand = response.candidates?.[0];
      if (!cand?.content?.parts?.length) {
        // Blocked by safety filters or empty answer
        history.splice(0, history.length, ...contents);
        return { reply: "Sorry, I can't help with that. Is there anything about appointments I can do for you?", trace };
      }
      contents.push(cand.content);

      const calls = response.functionCalls ?? [];
      if (calls.length === 0) {
        history.splice(0, history.length, ...contents);
        return { reply: (response.text || "").trim() || "(no reply)", trace };
      }

      // Run every call and answer them all in one turn.
      const parts = calls.map((c) => {
        const r = runTool(c.name, c.args);
        trace.push({ tool: c.name, input: c.args, ok: r.ok, output: r.content.slice(0, 600) });
        let payload;
        try { payload = r.ok ? { result: JSON.parse(r.content) } : { error: r.content }; }
        catch { payload = { result: r.content }; }
        return { functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response: payload } };
      });
      contents.push({ role: "user", parts });
    }
    history.splice(0, history.length, ...contents);
    return { reply: "That took more steps than expected — could you rephrase what you need?", trace };
  } catch (err) {
    throw friendly(err);
  }
}

function friendly(err) {
  if (err.status === 502) return err;
  const msg = err?.message || String(err);
  if (err instanceof ApiError) {
    if (err.status === 429) return httpError("Gemini free-tier limit reached on all models — wait a minute and try again.");
    if (err.status === 503) return httpError("Gemini is overloaded right now (all fallback models too) — try again in a minute.");
    if (err.status === 400 && /api key/i.test(msg)) return httpError("Gemini rejected the API key. Check GEMINI_API_KEY in .env.");
    if (err.status === 403) return httpError("Gemini API key not allowed (403). Make sure the key is from aistudio.google.com and the API is enabled.");
    if (err.status === 404) return httpError(`Gemini model "${model}" not found. Set GEMINI_MODEL in .env to a model listed in AI Studio.`);
    return httpError(`Gemini API error (${err.status}): ${msg.slice(0, 300)}`);
  }
  if (/fetch failed|ENOTFOUND|ECONN/i.test(msg)) return httpError("Couldn't reach the Gemini API. Check your internet connection.");
  return httpError(msg);
}

function httpError(message) { const e = new Error(message); e.status = 502; return e; }
