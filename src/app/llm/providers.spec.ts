import { ChatMessage } from '../models/chat.models';
import { parseGeminiResponse, toGeminiContents } from './gemini.provider';
import { toWireSchema } from './llm.types';
import { parseOpenAiResponse, toOpenAiMessages } from './openai.provider';

const history: ChatMessage[] = [
  { id: '1', timestamp: 0, role: 'user', content: 'Weather in Pune and Goa?' },
  {
    id: '2',
    timestamp: 0,
    role: 'assistant',
    content: '',
    toolCalls: [
      { id: 'c1', name: 'getIndiaTemperature', args: { cityOrRegion: 'Pune' }, thoughtSignature: 'sig' },
      { id: 'c2', name: 'getIndiaTemperature', args: { cityOrRegion: 'Goa' } },
    ],
  },
  { id: '3', timestamp: 0, role: 'tool', toolCallId: 'c1', name: 'getIndiaTemperature', content: '{"temperatureC":25}' },
  { id: '4', timestamp: 0, role: 'tool', toolCallId: 'c2', name: 'getIndiaTemperature', content: '{"temperatureC":30}' },
  { id: '5', timestamp: 0, role: 'notice', content: 'ui only', level: 'info' },
];

describe('Gemini adapter', () => {
  it('maps history to contents, grouping parallel function responses and echoing thought signatures', () => {
    const contents = toGeminiContents(history);
    expect(contents.length).toBe(3);
    expect(contents[0]).toEqual({ role: 'user', parts: [{ text: 'Weather in Pune and Goa?' }] });
    expect(contents[1].role).toBe('model');
    expect(contents[1].parts[0]).toEqual({
      functionCall: { name: 'getIndiaTemperature', args: { cityOrRegion: 'Pune' } },
      thoughtSignature: 'sig',
    });
    expect(contents[2].parts.map((p) => p.functionResponse?.response)).toEqual([{ temperatureC: 25 }, { temperatureC: 30 }]);
  });

  it('parses text and function calls (ignoring thought parts)', () => {
    const r = parseGeminiResponse({
      candidates: [
        {
          content: {
            parts: [
              { text: 'thinking…', thought: true },
              { text: 'Checking.' },
              { functionCall: { name: 'getAppointments', args: { date: '2026-12-12' } }, thoughtSignature: 'abc' },
            ],
          },
        },
      ],
    });
    expect(r.text).toBe('Checking.');
    expect(r.toolCalls[0]).toEqual(
      jasmine.objectContaining({ name: 'getAppointments', args: { date: '2026-12-12' }, thoughtSignature: 'abc' }),
    );
    expect(r.toolCalls[0].id).toBeTruthy();
  });

  it('throws on blocked prompts and softens SAFETY finishes', () => {
    expect(() => parseGeminiResponse({ promptFeedback: { blockReason: 'SAFETY' } })).toThrowError(/blocked/);
    expect(parseGeminiResponse({ candidates: [{ finishReason: 'SAFETY' }] }).text).toContain("can't help");
  });
});

describe('OpenAI adapter', () => {
  it('maps history to chat messages with tool_calls and tool results', () => {
    const msgs = toOpenAiMessages(history);
    expect(msgs.length).toBe(4); // notice is dropped
    expect(msgs[1]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'getIndiaTemperature', arguments: '{"cityOrRegion":"Pune"}' } },
        { id: 'c2', type: 'function', function: { name: 'getIndiaTemperature', arguments: '{"cityOrRegion":"Goa"}' } },
      ],
    });
    expect(msgs[2]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"temperatureC":25}' });
  });

  it('parses tool_calls and tolerates malformed argument JSON', () => {
    const r = parseOpenAiResponse({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              { id: 'a', type: 'function', function: { name: 'x', arguments: '{"k":1}' } },
              { id: 'b', type: 'function', function: { name: 'y', arguments: '{oops' } },
            ],
          },
        },
      ],
    });
    expect(r.text).toBe('');
    expect(r.toolCalls).toEqual([
      { id: 'a', name: 'x', args: { k: 1 } },
      { id: 'b', name: 'y', args: {} },
    ]);
  });
});

describe('toWireSchema', () => {
  it('strips local-only validation keywords', () => {
    expect(
      toWireSchema({
        type: 'object',
        properties: { d: { type: 'string', description: 'date', pattern: '^x$', maxLength: 3 } },
        required: ['d'],
      }),
    ).toEqual({ type: 'object', properties: { d: { type: 'string', description: 'date' } }, required: ['d'] });
  });
});
