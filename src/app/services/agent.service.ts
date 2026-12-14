import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  ChatMessage,
  GeminiContent,
  GeminiGenerateContentResponse,
  GeminiPart,
} from '../models/agent.models';
import { TOOL_REGISTRY, getGeminiFunctionDeclarations } from '../tools/tool-registry';
import { AppointmentStorageService } from './appointment-storage.service';

const MAX_TOOL_TURNS = 8;

@Injectable({
  providedIn: 'root',
})
export class AgentService {
  private readonly http = inject(HttpClient);
  private readonly storage = inject(AppointmentStorageService);

  private readonly _messages = signal<ChatMessage[]>(this.storage.loadChatMessages());
  private llmHistory: GeminiContent[] = this.storage.loadLlmHistory();

  /** Chat messages displayed in the UI. */
  readonly messages = this._messages.asReadonly();

  /** True while waiting for LLM responses or executing tools. */
  readonly isLoading = signal(false);

  /** Live status text while a tool executes (e.g. "Checking weather in Nagpur..."). */
  readonly activeToolStatus = signal<string | null>(null);

  /** True when the user has replaced the placeholder key in src/environments/environment.ts. */
  readonly isApiKeyConfigured = computed(() => {
    const key = environment.geminiApiKey?.trim();
    return Boolean(key && key !== 'YOUR_GEMINI_API_KEY');
  });

  async sendMessage(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text || this.isLoading()) {
      return;
    }

    const userMessage: ChatMessage = {
      id: this.createMessageId(),
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };

    this._messages.update((prev) => [...prev, userMessage]);
    this.storage.saveChatMessages(this._messages());

    if (!this.isApiKeyConfigured()) {
      this.appendAssistantMessage(
        'Gemini API key is not configured yet. Open `src/environments/environment.ts`, paste your API key into `geminiApiKey`, and reload the app.',
        [],
        true
      );
      return;
    }

    this.isLoading.set(true);
    this.activeToolStatus.set('Thinking...');

    // Work on a copy of LLM history so failed requests never leave dangling tool calls.
    const workingHistory: GeminiContent[] = [
      ...this.llmHistory,
      { role: 'user', parts: [{ text }] },
    ];
    const toolsUsedInTurn: string[] = [];

    try {
      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        const response = await this.callGeminiApi(workingHistory);
        const candidate = response.candidates?.[0];
        const modelContent = candidate?.content;

        if (!modelContent || !modelContent.parts?.length) {
          throw new Error(
            response.error?.message || 'Gemini returned an empty response.'
          );
        }

        const functionCalls = modelContent.parts
          .map((part) => part.functionCall)
          .filter((call): call is NonNullable<typeof call> => Boolean(call));

        if (functionCalls.length === 0) {
          const replyText = modelContent.parts
            .map((part) => part.text ?? '')
            .join('\n')
            .trim();

          workingHistory.push(modelContent);
          this.llmHistory = workingHistory;
          this.storage.saveLlmHistory(this.llmHistory);

          this.appendAssistantMessage(
            replyText || 'Done.',
            Array.from(new Set(toolsUsedInTurn))
          );
          return;
        }

        // Preserve exact model content (including any thoughtSignature metadata).
        workingHistory.push(modelContent);

        const functionResponseParts: GeminiPart[] = [];

        for (const call of functionCalls) {
          toolsUsedInTurn.push(call.name);
          const tool = TOOL_REGISTRY[call.name];

          if (!tool) {
            functionResponseParts.push({
              functionResponse: {
                name: call.name,
                response: {
                  error: `Unknown tool "${call.name}".`,
                },
              },
            });
            continue;
          }

          const args = call.args ?? {};
          const status = tool.statusLabel
            ? tool.statusLabel(args)
            : `Running ${tool.name}...`;
          this.activeToolStatus.set(status);

          let toolResult: Record<string, unknown>;
          try {
            toolResult = await tool.execute(args, {
              storage: this.storage,
              http: this.http,
            });
          } catch (toolError) {
            toolResult = {
              error: this.formatErrorMessage(toolError),
            };
          }

          functionResponseParts.push({
            functionResponse: {
              name: call.name,
              response: toolResult,
            },
          });
        }

        workingHistory.push({
          role: 'user',
          parts: functionResponseParts,
        });
        this.activeToolStatus.set('Synthesizing response...');
      }

      throw new Error(
        `Stopped after ${MAX_TOOL_TURNS} tool calls without a final answer.`
      );
    } catch (err) {
      this.appendAssistantMessage(
        `Error: ${this.formatErrorMessage(err)}`,
        Array.from(new Set(toolsUsedInTurn)),
        true
      );
    } finally {
      this.activeToolStatus.set(null);
      this.isLoading.set(false);
    }
  }

  clearChat(): void {
    if (this.isLoading()) {
      return;
    }
    this._messages.set([]);
    this.llmHistory = [];
    this.storage.clearChatHistory();
  }

  private async callGeminiApi(
    contents: GeminiContent[]
  ): Promise<GeminiGenerateContentResponse> {
    const model = environment.geminiModel?.trim() || 'gemini-2.5-flash';
    const apiKey = encodeURIComponent(environment.geminiApiKey.trim());
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const body = {
      systemInstruction: {
        parts: [{ text: this.buildSystemInstruction() }],
      },
      contents,
      tools: [
        {
          functionDeclarations: getGeminiFunctionDeclarations(),
        },
      ],
    };

    return firstValueFrom(
      this.http.post<GeminiGenerateContentResponse>(url, body)
    );
  }

  private buildSystemInstruction(): string {
    const now = new Date();
    const istFormatted = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(now);

    const istIsoDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    return [
      'You are a helpful, concise AI assistant running entirely inside the user’s Angular browser application.',
      `Current Indian Standard Time (IST / Asia/Kolkata): ${istFormatted} (ISO date: ${istIsoDate}).`,
      'Use this IST date/time whenever the user says "today", "tomorrow", or relative dates.',
      '',
      'Guidelines for tools:',
      '- For weather or temperature anywhere in India (cities, districts, or states), always call `getIndiaTemperature`.',
      '- For booking appointments, always call `bookAppointment` with `date` in YYYY-MM-DD format and a clear `timeSlot` (e.g. "10:00 AM"). If a required detail like title, attendeeName, date, or timeSlot is missing, ask briefly before booking.',
      '- If `bookAppointment` reports a slot conflict, explain the conflicting booking and ask the user for another time slot.',
      '- To check scheduled appointments, call `getAppointments` (passing `date` in YYYY-MM-DD when asking about a specific day).',
      '- If the user asks to retrieve data from a public JSON/REST API URL, call `fetchCustomUrlData`.',
      '- Never fabricate live weather or stored appointments—always rely on tool outputs.',
    ].join('\n');
  }

  private appendAssistantMessage(
    text: string,
    toolsUsed: string[],
    isError = false
  ): void {
    const message: ChatMessage = {
      id: this.createMessageId(),
      role: 'assistant',
      text,
      timestamp: new Date().toISOString(),
      toolsUsed: toolsUsed.length ? toolsUsed : undefined,
      isError: isError || undefined,
    };

    this._messages.update((prev) => [...prev, message]);
    this.storage.saveChatMessages(this._messages());
  }

  private createMessageId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `msg-${crypto.randomUUID().slice(0, 8)}`;
    }
    return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  private formatErrorMessage(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const apiMessage = err.error?.error?.message || err.error?.message;
      if (apiMessage) {
        return `${apiMessage} (HTTP ${err.status})`;
      }
      return err.message || `HTTP request failed with status ${err.status}`;
    }
    if (err instanceof Error) {
      return err.message;
    }
    return String(err);
  }
}
