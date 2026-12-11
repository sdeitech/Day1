import test from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { createAnthropicLlm } from '../src/agent/llm.js';
import { registry } from '../src/tools/registry.js';
import { INTENT_SYSTEM, CHAT_SYSTEM } from '../src/agent/prompts.js';
import { CLINIC_BOOK } from './scripted.js';

// No network: the SDK is given a fetch that records the request and returns a canned reply.
function stub(reply) {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...reply }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { sent, client: new Anthropic({ apiKey: 'test-key', fetch, maxRetries: 0 }) };
}

test('classify: asks for a structured answer, low effort, no forced tool and no sampling settings', async () => {
  const { sent, client } = stub({ content: [{ type: 'text', text: JSON.stringify(CLINIC_BOOK) }], stop_reason: 'end_turn' });
  const out = await createAnthropicLlm({ model: 'claude-opus-5-5', client }).classify({ message: 'Can I see someone Thursday?', history: ['hi'], page: 'clinic' });
  assert.deepEqual(out, CLINIC_BOOK);
  const { url, body } = sent[0];
  assert.match(url, /\/v1\/messages$/);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.system, INTENT_SYSTEM);
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.deepEqual(body.output_config.format.schema.properties.intent.enum, ['appointment', 'flowers', 'info', 'chitchat', 'other', 'unclear', 'urgent']);
  for (const k of ['tool_choice', 'tools', 'temperature', 'top_p', 'top_k', 'thinking']) assert.equal(body[k], undefined, `${k} must not be sent`);
  assert.match(body.messages[0].content, /Can I see someone Thursday\?/);
});

test('classify: a refusal or an unparseable answer is an error, so the router can retry or ask', async () => {
  for (const reply of [{ content: [], stop_reason: 'refusal' }, { content: [{ type: 'text', text: 'not json' }], stop_reason: 'end_turn' }]) {
    const { client } = stub(reply);
    await assert.rejects(() => createAnthropicLlm({ model: 'claude-opus-5-5', client }).classify({ message: 'x', history: [], page: 'other' }));
  }
});

test('step: sends only the lane tools, as plain definitions, and returns the stop reason and content untouched', async () => {
  const content = [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 'toolu_1', name: 'parse_date', input: { text: 'tomorrow' } }];
  const { sent, client } = stub({ content, stop_reason: 'tool_use' });
  const tools = registry.modelSchemas('flowers');
  const res = await createAnthropicLlm({ model: 'claude-opus-5-5', client }).step({ system: 'S', tools, messages: [{ role: 'user', content: 'go' }] });
  assert.deepEqual(res, { stopReason: 'tool_use', content });
  const { body } = sent[0];
  assert.deepEqual(body.tools.map((t) => t.name), tools.map((t) => t.name));
  assert.ok(!body.tools.some((t) => t.name.startsWith('clinic_')), 'clinic tools are not even offered in the flower lane');
  assert.ok(body.tools.every((t) => t.input_schema.type === 'object' && !('$schema' in t.input_schema)));
  assert.equal(body.output_config.effort, 'medium');
  for (const k of ['tool_choice', 'temperature', 'top_p', 'top_k', 'thinking']) assert.equal(body[k], undefined, `${k} must not be sent`);
});

test('chat: the model is given the facts as REFERENCE and writes only the words, at low effort, with no tools', async () => {
  const { sent, client } = stub({ content: [{ type: 'text', text: 'We are open Monday to Friday.' }], stop_reason: 'end_turn' });
  const text = await createAnthropicLlm({ model: 'claude-opus-5-5', client }).chat({ kind: 'answer', message: 'when are you open?', history: ['hi'], previous: 'Hello!', reference: 'Clinic: open Monday to Friday.' });
  assert.equal(text, 'We are open Monday to Friday.');
  const { body } = sent[0];
  assert.equal(body.system, CHAT_SYSTEM);
  assert.equal(body.output_config.effort, 'low');
  for (const k of ['tools', 'tool_choice', 'temperature', 'top_p', 'top_k', 'thinking']) assert.equal(body[k], undefined, `${k} must not be sent`);
  assert.match(body.messages[0].content, /REFERENCE:\nClinic: open Monday to Friday\./);
  assert.match(body.messages[0].content, /PREVIOUS \(your last message\): "Hello!"/);
});
