import { Injectable } from '@angular/core';
import { ChatMessage } from '../models/chat.models';

export const CHAT_HISTORY_STORAGE_KEY = 'india-ai-agent.chat-history.v1';
const MAX_STORED_MESSAGES = 200;

/** Persists the conversation (including tool calls/results) so the agent keeps context across reloads. */
@Injectable({ providedIn: 'root' })
export class ChatHistoryStorageService {
  load(): ChatMessage[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(CHAT_HISTORY_STORAGE_KEY) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((m) => m && typeof m.role === 'string' && typeof m.id === 'string') : [];
    } catch {
      return [];
    }
  }

  save(messages: ChatMessage[]): void {
    try {
      localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
    } catch {
      // Storage full/unavailable: chat keeps working in memory.
    }
  }

  clear(): void {
    localStorage.removeItem(CHAT_HISTORY_STORAGE_KEY);
  }
}
