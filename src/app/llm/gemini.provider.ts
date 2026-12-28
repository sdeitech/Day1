import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ChatMessage, ToolCall, newId } from '../models/chat.models';
import { LlmProvider, LlmRequest, LlmResponse, parseToolContent, toWireSchema } from './llm.types';

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}
export interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

@Injectable({ providedIn: 'root' })
export class GeminiProvider implements LlmProvider {
  private readonly http = inject(HttpClient);
  readonly name = 'Gemini';

  isConfigured(): boolean {
    return environment.gemini.apiKey.trim().length > 0;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const { apiKey, model, baseUrl } = environment.gemini;
    const body = {
      systemInstruction: { parts: [{ text: request.systemPrompt }] },
      contents: toGeminiContents(request.messages),
      ...(request.tools.length
        ? {
            tools: [
              {
                functionDeclarations: request.tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parameters: toWireSchema(t.parameters),
                })),
              },
            ],
          }
        : {}),
      generationConfig: { temperature: 0.2 },
    };
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await firstValueFrom(
      this.http.post<GeminiResponse>(url, body, { headers: { 'x-goog-api-key': apiKey.trim() } }),
    );
    return parseGeminiResponse(res);
  }
}

export function toGeminiContents(messages: ChatMessage[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) {
        parts.push({
          functionCall: { name: tc.name, args: tc.args },
          ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
        });
      }
      if (parts.length) contents.push({ role: 'model', parts });
    } else if (m.role === 'tool') {
      const part: GeminiPart = { functionResponse: { name: m.name, response: parseToolContent(m.content) } };
      const last = contents.at(-1);
      // Parallel tool results must be grouped into a single user turn.
      if (last?.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else contents.push({ role: 'user', parts: [part] });
    }
  }
  return contents;
}

export function parseGeminiResponse(res: GeminiResponse): LlmResponse {
  const candidate = res.candidates?.[0];
  if (!candidate) {
    const reason = res.promptFeedback?.blockReason;
    throw new Error(reason ? `Gemini blocked the request (${reason}).` : 'Gemini returned no candidates.');
  }
  const parts = candidate.content?.parts ?? [];
  const text = parts
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join('');
  const toolCalls: ToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p) => ({
      id: p.functionCall!.id ?? newId(),
      name: p.functionCall!.name,
      args: p.functionCall!.args ?? {},
      ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
    }));
  if (!text && !toolCalls.length && candidate.finishReason === 'SAFETY') {
    return { text: "Sorry, I can't help with that request.", toolCalls: [] };
  }
  return { text, toolCalls };
}
