import { BUSINESSES } from "./config.js";
import { checkInput, GuardrailViolation, maskSensitiveObject } from "./guardrails.js";
import { getToolDefinitions, executeTool } from "./tools.js";
import { runMockTurn } from "./mock-agent.js";

const MAX_STEPS = 6;
const sessions = new Map();

function getSession(sessionId, environment) {
  const key = `${sessionId}::${environment}`;
  if (!sessions.has(key)) {
    sessions.set(key, { history: [], pending: {} });
  }
  return sessions.get(key);
}

function buildSystemPrompt(environment) {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const biz = BUSINESSES[environment];

  if (environment === "flower_shop") {
    return `You are the AI Concierge for ${biz.name} (environment: flower_shop).
Today's date is ${today}; tomorrow is ${tomorrow}.
Help customers browse the flower catalog, place delivery orders (collecting customer_name, contact_phone, item_id, quantity, delivery_date, delivery_address before calling place_order), look up orders, update orders, or cancel orders.
Never invent order IDs or prices—always call tools and report exact tool results clearly.`;
  }

  return `You are the AI Concierge for ${biz.name} (environment: clinical).
Today's date is ${today}; tomorrow is ${tomorrow}.
Help patients list doctors, check open appointment slots, book appointments (collecting patient_name, contact_phone, provider_id, date, time_slot before calling book_appointment), look up appointments, reschedule, or cancel appointments.
Never invent appointment IDs or doctor slots—always call tools and report exact tool results clearly.`;
}

async function callOpenRouterAgent({ messages, tools, apiKey, model = "openrouter/free" }) {
  const attempts =
    model === "openrouter/free"
      ? [
          { model: "nvidia/nemotron-3.5-super-vl:free", extraBody: { reasoning: { enabled: false } }, timeout: 14000 },
          { model: "nvidia/nemotron-3.5-lightning:free", extraBody: { reasoning: { enabled: false } }, timeout: 14000 },
          { model: "openrouter/free", extraBody: {}, timeout: 20000 }
        ]
      : [{ model, extraBody: {}, timeout: 18000 }];

  let lastErr = null;
  for (const attempt of attempts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), attempt.timeout);
    try {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:3003",
          "X-Title": "Day1 Booking Concierge Agent"
        },
        body: JSON.stringify({
          model: attempt.model,
          temperature: 0.1,
          max_tokens: 900,
          ...attempt.extraBody,
          tools,
          messages
        }),
        signal: ctrl.signal
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || `OpenRouter HTTP ${res.status}`);
      const choice = json?.choices?.[0]?.message;
      if (!choice) throw new Error("Empty model choice.");
      return { message: choice, model: json?.model || attempt.model };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error("OpenRouter agent failed.");
}

export async function runAgentTurn({
  sessionId = "default",
  environment = "clinical",
  message,
  mode = "auto",
  store
}) {
  const env = environment === "flower_shop" ? "flower_shop" : "clinical";
  const trace = [];

  let cleanMessage;
  try {
    cleanMessage = checkInput(message);
    trace.push({ layer: "guardrail", name: "input_check", result: { passed: true, length: cleanMessage.length } });
  } catch (err) {
    if (err instanceof GuardrailViolation) {
      trace.push({ layer: "guardrail", name: "input_check", result: { passed: false, reason: err.message } });
      return {
        reply: err.message,
        environment: env,
        engine_used: "guardrail_blocked",
        model: null,
        trace
      };
    }
    throw err;
  }

  const session = getSession(sessionId, env);
  const apiKey = process.env.OPENROUTER_API_KEY;
  const shouldUseLlm = mode !== "mock" && Boolean(apiKey);

  if (!shouldUseLlm) {
    const reply = runMockTurn({ environment: env, message: cleanMessage, sessionState: session, store, trace });
    session.history.push({ role: "user", content: cleanMessage });
    session.history.push({ role: "assistant", content: reply });
    if (session.history.length > 20) session.history = session.history.slice(-20);
    return {
      reply,
      environment: env,
      engine_used: "offline_mock",
      model: null,
      trace
    };
  }

  const tools = getToolDefinitions(env);
  const loopMessages = [
    { role: "system", content: buildSystemPrompt(env) },
    ...session.history.slice(-14),
    { role: "user", content: cleanMessage }
  ];

  let usedModel = null;
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const { message: assistantMsg, model } = await callOpenRouterAgent({
        messages: loopMessages,
        tools,
        apiKey,
        model: process.env.OPENROUTER_MODEL || "openrouter/free"
      });
      usedModel = model;

      const toolCalls = Array.isArray(assistantMsg.tool_calls) ? assistantMsg.tool_calls : [];
      if (toolCalls.length === 0) {
        const finalText = (assistantMsg.content || "").trim() || "How else can I assist you?";
        trace.push({ layer: "model", name: "final_response", model, step: step + 1 });
        session.history.push({ role: "user", content: cleanMessage });
        session.history.push({ role: "assistant", content: finalText });
        if (session.history.length > 20) session.history = session.history.slice(-20);
        return {
          reply: finalText,
          environment: env,
          engine_used: "openrouter_agent",
          model: usedModel,
          trace
        };
      }

      loopMessages.push(assistantMsg);
      trace.push({
        layer: "model",
        name: "tool_request",
        model,
        step: step + 1,
        tools: toolCalls.map((tc) => tc.function?.name)
      });

      for (const tc of toolCalls) {
        const toolName = tc.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolResult = executeTool(env, toolName, parsedArgs, store);
        trace.push({
          layer: "tool",
          name: toolName,
          args: maskSensitiveObject(parsedArgs),
          result: maskSensitiveObject(toolResult)
        });
        loopMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult)
        });
      }
    }

    throw new Error("Max agent steps exceeded.");
  } catch (err) {
    trace.push({ layer: "guardrail", name: "llm_fallback", reason: err.message });
    const fallbackReply = runMockTurn({ environment: env, message: cleanMessage, sessionState: session, store, trace });
    session.history.push({ role: "user", content: cleanMessage });
    session.history.push({ role: "assistant", content: fallbackReply });
    return {
      reply: fallbackReply,
      environment: env,
      engine_used: "offline_mock_fallback",
      model: usedModel,
      trace
    };
  }
}
