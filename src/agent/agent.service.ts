import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'crypto';
import { ShopService } from '../shop/shop.service';
import { SYSTEM_PROMPT, runTool, tools } from './tools';
import { MockState, mockChat, newMockState } from './mock-brain';

const MAX_STEPS = 8;

@Injectable()
export class AgentService {
  private readonly log = new Logger(AgentService.name);
  private client?: Anthropic;
  private readonly model: string;
  private readonly sessions = new Map<string, Anthropic.MessageParam[]>();
  private readonly mockSessions = new Map<string, MockState>();
  readonly mock: boolean;

  constructor(
    private readonly shop: ShopService,
    config: ConfigService,
  ) {
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    const forceMock = ['true', '1'].includes(String(config.get('MOCK_MODE')).toLowerCase());
    this.mock = forceMock || !apiKey;
    if (this.mock) this.log.warn(`MOCK MODE (${forceMock ? 'MOCK_MODE=true' : 'no ANTHROPIC_API_KEY'}): replies come from a rule-based stub, not Claude`);
    else this.client = new Anthropic({ apiKey });
    this.model = config.get<string>('ANTHROPIC_MODEL') ?? 'claude-sonnet-5-5';
  }

  reset(sessionId: string) {
    const a = this.sessions.delete(sessionId);
    const b = this.mockSessions.delete(sessionId);
    return { cleared: a || b };
  }

  async chat(message: string, sessionId: string = randomUUID()) {
    if (this.mock) {
      const state = this.mockSessions.get(sessionId) ?? newMockState();
      this.mockSessions.set(sessionId, state);
      return { sessionId, mode: 'mock', ...mockChat(this.shop, state, message) };
    }
    if (!this.client) throw new ServiceUnavailableException('ANTHROPIC_API_KEY is not configured');
    const history = this.sessions.get(sessionId) ?? [];
    const messages: Anthropic.MessageParam[] = [...history, { role: 'user', content: message }];
    const system = SYSTEM_PROMPT.replace('{{TODAY}}', new Date().toISOString().slice(0, 10));
    const toolCalls: { name: string; input: unknown; result: unknown }[] = [];

    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await this.client.messages.create({
        model: this.model,
        max_tokens: 1024,
        system,
        tools,
        messages,
      });
      messages.push({ role: 'assistant', content: res.content });

      if (res.stop_reason !== 'tool_use') {
        this.sessions.set(sessionId, messages);
        const reply = res.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
        return { sessionId, mode: 'claude', reply, toolCalls };
      }

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of res.content) {
        if (block.type !== 'tool_use') continue;
        let result: unknown;
        let isError = false;
        try {
          result = runTool(this.shop, block.name, block.input);
        } catch (e) {
          result = { error: (e as Error).message };
          isError = true;
        }
        toolCalls.push({ name: block.name, input: block.input, result });
        results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(result), is_error: isError });
      }
      messages.push({ role: 'user', content: results });
    }
    // Don't persist a half-finished tool loop.
    return { sessionId, reply: 'Sorry, I could not finish that request. Please try again.', toolCalls };
  }
}
