import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ChatMessage } from '../models/chat.models';
import { LlmProvider, LlmRequest, LlmResponse, toWireSchema } from './llm.types';

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type OpenAiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface OpenAiResponse {
  choices: { message: { content: string | null; tool_calls?: OpenAiToolCall[] }; finish_reason?: string }[];
}

@Injectable({ providedIn: 'root' })
export class OpenAiProvider implements LlmProvider {
  private readonly http = inject(HttpClient);
  readonly name = 'OpenAI';

  isConfigured(): boolean {
    return environment.openai.apiKey.trim().length > 0;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const { apiKey, model, baseUrl } = environment.openai;
    const body = {
      model,
      temperature: 0.2,
      messages: [{ role: 'system', content: request.systemPrompt }, ...toOpenAiMessages(request.messages)],
      ...(request.tools.length
        ? {
            tools: request.tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: toWireSchema(t.parameters) },
            })),
          }
        : {}),
    };
    const res = await firstValueFrom(
      this.http.post<OpenAiResponse>(`${baseUrl}/chat/completions`, body, {
        headers: { Authorization: `Bearer ${apiKey.trim()}` },
      }),
    );
    return parseOpenAiResponse(res);
  }
}

export function toOpenAiMessages(messages: ChatMessage[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.content || null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.id,
                type: 'function' as const,
                function: { name: tc.name, arguments: JSON.stringify(tc.args) },
              })),
            }
          : {}),
      });
    } else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
  }
  return out;
}

export function parseOpenAiResponse(res: OpenAiResponse): LlmResponse {
  const message = res.choices?.[0]?.message;
  if (!message) throw new Error('OpenAI returned no choices.');
  return {
    text: message.content ?? '',
    toolCalls: (message.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: safeParseArgs(tc.function.arguments),
    })),
  };
}

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
