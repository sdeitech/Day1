import { InjectionToken, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { GeminiProvider } from './gemini.provider';
import { LlmProvider } from './llm.types';
import { OpenAiProvider } from './openai.provider';

/** The active LLM. Override this token in tests (or to add Claude, Ollama, …). */
export const LLM_PROVIDER = new InjectionToken<LlmProvider>('LLM_PROVIDER', {
  providedIn: 'root',
  factory: () => (environment.llmProvider === 'openai' ? inject(OpenAiProvider) : inject(GeminiProvider)),
});
