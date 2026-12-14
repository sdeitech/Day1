// Small multi-agent runtime on Gemini function calling: agents, tools and handoffs.
import { BookingError } from './common.js';
import { config } from './config.js';

export class Agent {
  /**
   * @param {object} o
   * @param {string} o.name
   * @param {string} o.description   shown to other agents in the handoff tool
   * @param {(ctx: object) => string} o.instructions  system prompt builder
   * @param {Array} [o.tools]        from defineTool()
   * @param {Agent[]} [o.handoffs]   agents this one can transfer to
   */
  constructor({ name, description, instructions, tools = [], handoffs = [] }) {
    Object.assign(this, { name, description, instructions, tools, handoffs });
  }

  get handoffToolName() {
    return `transfer_to_${this.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
  }
}

/**
 * @param {object} o
 * @param {(result: object) => string} [o.summarize]  for tools that WRITE data: a plain-text
 *   confirmation used if the model fails after the write (so the customer still gets the ID).
 */
export function defineTool({ name, description, parameters, handler, summarize }) {
  return { name, handler, summarize, declaration: { name, description, parameters: parameters ?? { type: 'object', properties: {} } } };
}

const handoffDeclaration = (target) => ({
  name: target.handoffToolName,
  description: `Hand the conversation to the ${target.name}. ${target.description}`,
  parameters: { type: 'object', properties: { reason: { type: 'string', description: 'One line on why you are transferring.' } } },
});

const textOf = (parts) => parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();

/**
 * Run one user turn. Mutates `history` (Gemini `contents`) in place.
 * If the model fails AFTER a booking was written, the turn is closed with a deterministic
 * confirmation instead of an error, so the customer never retries and double-books.
 * @returns {Promise<{text: string, agent: Agent, toolsUsed: string[], degraded?: boolean}>}
 */
export async function runTurn({ client, agent, history, context, onEvent = () => {}, maxSteps = config.maxSteps, deadline = Date.now() + config.turnTimeoutMs }) {
  const toolsUsed = [];
  const writes = []; // summaries of successful data changes in this turn

  for (let step = 0; step < maxSteps; step++) {
    let content;
    try {
      content = await client.generate({
        systemInstruction: agent.instructions(context),
        contents: history,
        tools: [...agent.tools.map((t) => t.declaration), ...agent.handoffs.map(handoffDeclaration)],
        deadline,
      });
    } catch (err) {
      if (!writes.length) throw err; // nothing changed: caller rolls the turn back
      const text = `${writes.join('\n')}\n\n(Your booking is saved. I couldn't finish my reply because the AI service is busy. Please don't book again.)`;
      history.push({ role: 'model', parts: [{ text }] });
      onEvent({ type: 'degraded', error: err });
      return { text, agent, toolsUsed, degraded: true };
    }

    const parts = content.parts ?? [];
    const calls = parts.filter((p) => p.functionCall);

    if (!calls.length) {
      const text = textOf(parts) || "Sorry, I couldn't put together an answer. Could you rephrase that?";
      // Keep raw parts (thought signatures) when there is real text; never push an empty model turn.
      history.push(textOf(parts) ? { role: 'model', parts } : { role: 'model', parts: [{ text }] });
      return { text, agent, toolsUsed };
    }

    history.push({ role: 'model', parts }); // unchanged, so thoughtSignatures survive
    const responses = [];
    let next = null;
    for (const { functionCall } of calls) {
      const { name, args = {}, id } = functionCall;
      let response;
      const target = agent.handoffs.find((h) => h.handoffToolName === name);
      if (target) {
        next = target;
        response = { ok: true, result: `Transferred to ${target.name}. Continue helping the customer from here.` };
        onEvent({ type: 'handoff', from: agent.name, to: target.name });
      } else {
        const tool = agent.tools.find((t) => t.name === name);
        if (!tool) response = { ok: false, error: `Unknown tool '${name}'.` };
        else {
          try {
            const result = await tool.handler(args, context);
            response = { ok: true, result };
            if (tool.summarize) writes.push(tool.summarize(result));
          } catch (err) {
            if (!(err instanceof BookingError)) onEvent({ type: 'error', tool: name, error: err });
            response = { ok: false, error: err instanceof BookingError ? err.message : `Internal error in ${name}. Apologise and offer to try again.` };
          }
        }
        toolsUsed.push(name);
        onEvent({ type: 'tool', agent: agent.name, name, args, ok: response.ok, response });
      }
      responses.push({ functionResponse: { name, response, ...(id && { id }) } });
    }
    history.push({ role: 'user', parts: responses });
    if (next) agent = next;
  }
  const text = writes.length
    ? `${writes.join('\n')}\n\n(Your booking is saved.)`
    : 'Sorry, that took too many steps. Could you split your request into smaller parts?';
  history.push({ role: 'model', parts: [{ text }] });
  return { text, agent, toolsUsed };
}
