/**
 * App configuration.
 *
 * ⚠️  This is a 100% frontend app: anything in this file (including the API key)
 * is shipped to the browser. Use a restricted / low-quota key for local demos only,
 * and never commit a real key (see README → "Keep your key out of git").
 */
export type LlmProviderName = 'gemini' | 'openai';

export const environment = {
  production: false,

  /** Which LLM to call: 'gemini' or 'openai'. */
  llmProvider: 'gemini' as LlmProviderName,

  gemini: {
    apiKey: '', // ← paste your Google AI Studio key here
    model: 'gemini-2.5-flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },

  openai: {
    apiKey: '', // ← or paste your OpenAI key here and set llmProvider: 'openai'
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1',
  },

  agent: {
    /** Max LLM round-trips per user message (stops runaway tool loops). */
    maxToolIterations: 6,
    /** Max tool calls honoured from a single LLM response. */
    maxToolCallsPerStep: 4,
    /** How many past messages are sent to the LLM as context. */
    maxContextMessages: 40,
    /** Hard timeout for any single tool execution. */
    toolTimeoutMs: 15_000,
  },

  guardrails: {
    maxUserMessageLength: 2000,
    /** Client-side rate limit to protect your API quota. */
    maxMessagesPerMinute: 10,
    /** Tool output is truncated to this many characters before going back to the LLM. */
    maxToolResultChars: 6000,
    /** Final assistant replies are truncated to this many characters. */
    maxOutputChars: 8000,
    maxAppointments: 200,
    maxBookingDaysAhead: 365,
    /**
     * Hosts that fetchCustomUrlData may call (subdomains included).
     * Add your own public APIs here. Use ['*'] to allow any public HTTPS host (not recommended:
     * a prompt-injected model could then send chat data to an arbitrary server).
     */
    allowedFetchHosts: [
      'api.open-meteo.com',
      'geocoding-api.open-meteo.com',
      'api.postalpincode.in',
      'restcountries.com',
      'jsonplaceholder.typicode.com',
      'api.github.com',
    ] as string[],
  },
};
