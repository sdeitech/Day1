import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { IntentResult } from './schemas.js';
import { INTENT_SYSTEM, CHAT_SYSTEM } from './prompts.js';

// The only file that talks to the model service. Everything else sees two functions: classify and step.
export function createAnthropicLlm({ model, client } = {}) {
  const api = client ?? new Anthropic(); // credentials: ANTHROPIC_API_KEY, or a login from `ant auth login`
  return {
    // One call that fills the fixed answer box. Structured output, so code can read it.
    async classify({ message, history, page, offer = null }) {
      const res = await api.messages.parse({
        model,
        max_tokens: 4000,
        system: INTENT_SYSTEM,
        messages: [{
          role: 'user',
          content: `Page the person is on: ${page}\nWhat the assistant has just offered: ${offer ?? 'nothing'}\nEarlier messages from this person, oldest first: ${JSON.stringify(history)}\nNew message: ${JSON.stringify(message)}`,
        }],
        output_config: { effort: 'low', format: zodOutputFormat(IntentResult) },
      });
      if (res.stop_reason === 'refusal') throw new Error('refusal');
      if (!res.parsed_output) throw new Error('no parsed output');
      return res.parsed_output;
    },

    // The words for a reply that involves no booking or order. The facts are handed in as REFERENCE; the model only phrases them.
    async chat({ kind, message, history, previous, reference }) {
      const res = await api.messages.create({
        model,
        max_tokens: 800,
        system: CHAT_SYSTEM,
        messages: [{
          role: 'user',
          content: `kind: ${kind}\nEarlier messages from this person, oldest first: ${JSON.stringify(history)}\nPREVIOUS (your last message): ${JSON.stringify(previous ?? '')}\nNew message: ${JSON.stringify(message)}\nREFERENCE:\n${reference}`,
        }],
        output_config: { effort: 'low' },
      });
      if (res.stop_reason === 'refusal') throw new Error('refusal');
      return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    },

    // One turn of the lane's loop. The tools are offered here; whether a call runs is decided by the gate.
    // No tool_choice is sent: forcing a tool is refused on this model, and the gate does not depend on it.
    async step({ system, tools, messages }) {
      const res = await api.messages.create({ model, max_tokens: 16000, system, tools, messages, output_config: { effort: 'medium' } });
      return { stopReason: res.stop_reason, content: res.content };
    },
  };
}
