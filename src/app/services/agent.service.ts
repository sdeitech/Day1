import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { RateLimiter, checkUserInput, sanitizeModelOutput } from '../guardrails/guardrails';
import { LLM_PROVIDER } from '../llm/llm-provider.token';
import { ChatMessage, NoticeMessage, newId } from '../models/chat.models';
import { ToolRegistry } from '../tools/tool-registry';
import { ChatHistoryStorageService } from './chat-history-storage.service';
import { buildSystemPrompt } from './system-prompt';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type NewMessage = DistributiveOmit<ChatMessage, 'id' | 'timestamp'>;

/**
 * Runs the agent loop entirely in the browser:
 *   user msg → LLM → (tool calls → execute → results → LLM)* → final reply
 */
@Injectable({ providedIn: 'root' })
export class AgentService {
  private readonly provider = inject(LLM_PROVIDER);
  private readonly tools = inject(ToolRegistry);
  private readonly history = inject(ChatHistoryStorageService);
  private readonly cfg = environment.agent;
  private readonly guard = environment.guardrails;
  private readonly rateLimiter = new RateLimiter(this.guard.maxMessagesPerMinute, 60_000);

  private readonly _messages = signal<ChatMessage[]>(this.history.load());
  private readonly _isLoading = signal(false);
  private readonly _activeToolStatus = signal<string | null>(null);

  readonly messages = this._messages.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  /** e.g. "Checking weather in Nagpur…" while a tool is running. */
  readonly activeToolStatus = this._activeToolStatus.asReadonly();
  readonly providerName = this.provider.name;

  isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  async sendMessage(raw: string): Promise<void> {
    if (this._isLoading()) return;

    // --- Input guardrails -------------------------------------------------
    const check = checkUserInput(raw, this.guard.maxUserMessageLength);
    if (!check.allowed) {
      if (check.reason !== 'empty') this.notice(check.message ?? 'Message blocked.', 'warning');
      return;
    }
    if (!this.provider.isConfigured()) {
      this.notice(
        `No ${this.provider.name} API key configured. Paste your key into src/environments/environment.ts and restart ng serve.`,
        'error',
      );
      return;
    }
    if (!this.rateLimiter.tryAcquire()) {
      const secs = Math.ceil(this.rateLimiter.retryAfterMs() / 1000);
      this.notice(`Slow down a little — you can send another message in ${secs}s.`, 'warning');
      return;
    }

    this.append({ role: 'user', content: check.sanitized });
    if (check.redactions.length) {
      this.notice(`For your safety, I masked the following before sending: ${check.redactions.join(', ')}.`, 'info');
    }

    // --- Agent loop -------------------------------------------------------
    this._isLoading.set(true);
    try {
      await this.runToolLoop();
    } catch (err) {
      this.notice(describeLlmError(err, this.provider.name), 'error');
    } finally {
      this._isLoading.set(false);
      this._activeToolStatus.set(null);
    }
  }

  clearConversation(): void {
    this._messages.set([]);
    this.history.clear();
  }

  private async runToolLoop(): Promise<void> {
    for (let step = 0; step < this.cfg.maxToolIterations; step++) {
      this._activeToolStatus.set(step === 0 ? null : 'Thinking…');
      const response = await this.provider.complete({
        systemPrompt: buildSystemPrompt(),
        messages: buildContextWindow(this._messages(), this.cfg.maxContextMessages),
        tools: this.tools.definitions(),
      });

      const calls = response.toolCalls.slice(0, this.cfg.maxToolCallsPerStep);
      if (!calls.length) {
        const text = sanitizeModelOutput(response.text, this.secrets(), this.guard.maxOutputChars);
        this.append({ role: 'assistant', content: text || "Sorry, I couldn't come up with a response. Please try rephrasing." });
        return;
      }

      this.append({ role: 'assistant', content: response.text, toolCalls: calls });
      for (const call of calls) {
        this._activeToolStatus.set(this.tools.statusFor(call));
        const content = await this.tools.execute(call);
        this.append({ role: 'tool', toolCallId: call.id, name: call.name, content });
      }
    }
    this.notice(
      `I stopped after ${this.cfg.maxToolIterations} steps to avoid a runaway loop. Please rephrase or narrow your request.`,
      'warning',
    );
  }

  private secrets(): string[] {
    return [environment.gemini.apiKey, environment.openai.apiKey].map((k) => k.trim()).filter(Boolean);
  }

  private notice(content: string, level: NoticeMessage['level']): void {
    this.append({ role: 'notice', content, level });
  }

  private append(message: NewMessage): void {
    const full = { ...message, id: newId(), timestamp: Date.now() } as ChatMessage;
    this._messages.update((list) => [...list, full]);
    this.history.save(this._messages());
  }
}

/**
 * Picks the most recent LLM-relevant messages. Never starts mid-turn, so a tool
 * result is never sent without the assistant message that requested it.
 */
export function buildContextWindow(messages: ChatMessage[], maxMessages: number): ChatMessage[] {
  const relevant = messages.filter((m) => m.role !== 'notice');
  let window = relevant.slice(-maxMessages);
  const firstUser = window.findIndex((m) => m.role === 'user');
  window = firstUser === -1 ? [] : window.slice(firstUser);
  return window.filter((m) => !(m.role === 'assistant' && !m.content && !m.toolCalls?.length));
}

export function describeLlmError(err: unknown, provider: string): string {
  if (err instanceof HttpErrorResponse) {
    const apiMsg: string | undefined = err.error?.error?.message;
    if (err.status === 0) return `Couldn't reach ${provider}. Check your internet connection.`;
    if (err.status === 400) return `${provider} rejected the request: ${apiMsg ?? 'bad request'}.`;
    if (err.status === 401 || err.status === 403) return `${provider} rejected your API key (HTTP ${err.status}). Check environment.ts.`;
    if (err.status === 404) return `${provider} model not found: ${apiMsg ?? 'check the model name in environment.ts'}.`;
    if (err.status === 429) return `${provider} rate limit / quota exceeded. Wait a moment and try again.`;
    return `${provider} error (HTTP ${err.status}): ${apiMsg ?? err.message}`;
  }
  return `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
}
