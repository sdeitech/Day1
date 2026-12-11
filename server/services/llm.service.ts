import {
  GoogleGenAI,
  FunctionCallingConfigMode,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';
import { InspectionData, UXReport } from '../types.js';

export type LlmProvider = 'gemini';

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string;
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
}

export interface LlmAgentResponse {
  toolCalls: LlmToolCall[];
  text?: string;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: LlmProvider,
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

const REPORT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    website: {
      type: 'object',
      properties: {
        requestedUrl: { type: 'string' },
        finalUrl: { type: 'string' },
        title: { type: 'string' },
        screenshotUrl: { type: 'string' },
      },
      required: ['requestedUrl', 'finalUrl', 'title', 'screenshotUrl'],
      additionalProperties: false,
    },
    overallScore: { type: 'number' },
    summary: { type: 'string' },
    totalIssues: { type: 'integer' },
    issueBreakdown: {
      type: 'object',
      properties: {
        critical: { type: 'integer' },
        medium: { type: 'integer' },
        minor: { type: 'integer' },
      },
      required: ['critical', 'medium', 'minor'],
      additionalProperties: false,
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          severity: {
            type: 'string',
            enum: ['critical', 'medium', 'minor'],
          },
          suggestedSolution: { type: 'string' },
          category: { type: 'string' },
        },
        required: [
          'id',
          'title',
          'description',
          'severity',
          'suggestedSolution',
          'category',
        ],
        additionalProperties: false,
      },
    },
    accessibility: {
      type: 'object',
      properties: {
        observations: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      required: ['observations'],
      additionalProperties: false,
    },
    responsive: {
      type: 'object',
      properties: {
        observations: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      required: ['observations'],
      additionalProperties: false,
    },
    generatedAt: { type: 'string' },
  },
  required: [
    'website',
    'overallScore',
    'summary',
    'totalIssues',
    'issueBreakdown',
    'findings',
    'accessibility',
    'responsive',
    'generatedAt',
  ],
  additionalProperties: false,
};

export const AGENT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'inspectWebsite',
    description:
      'Open a public website with Playwright and collect its title, URL, headings, links, buttons, images, forms, layout metrics, and a screenshot.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Absolute public HTTP or HTTPS website URL.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'analyzeAccessibility',
    description:
      'Analyze collected page data for image alt text, heading hierarchy, button labels, and form labels.',
    parameters: {
      type: 'object',
      properties: {
        pageData: {
          type: 'object',
          description: 'Website inspection data returned by inspectWebsite.',
        },
      },
      required: ['pageData'],
      additionalProperties: false,
    },
  },
  {
    name: 'analyzeResponsiveLayout',
    description:
      'Inspect desktop, tablet, and mobile viewport layouts and capture screenshots.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Absolute public HTTP or HTTPS website URL.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'generateUXReport',
    description:
      'Generate an evidence-based structured UI/UX report from the collected inspection data.',
    parameters: {
      type: 'object',
      properties: {
        inspectionData: {
          type: 'object',
          description:
            'Combined website, accessibility, and responsive inspection data.',
        },
      },
      required: ['inspectionData'],
      additionalProperties: false,
    },
  },
];

export class LlmService {
  private readonly provider: LlmProvider = 'gemini';
  private client?: GoogleGenAI;

  constructor() {
    const configured =
      process.env.LLM_PROVIDER?.trim().toLowerCase() || 'gemini';
    if (configured !== 'gemini') {
      throw new ConfigurationError(
        `Unsupported LLM_PROVIDER "${configured}". This application requires gemini.`,
      );
    }
  }

  getProvider(): LlmProvider {
    return this.provider;
  }

  isConfigured(): boolean {
    return Boolean(
      process.env.GEMINI_API_KEY?.trim() &&
        process.env.GEMINI_MODEL?.trim(),
    );
  }

  async createAgentResponse(
    messages: LlmMessage[],
  ): Promise<LlmAgentResponse> {
    try {
      const client = this.getClient();
      const { systemInstruction, contents } = this.toGeminiMessages(messages);
      const response = await this.withGeminiRetry(() =>
        client.models.generateContent({
          model: this.getModel(),
          contents,
          config: {
            systemInstruction,
            tools: [
              {
                functionDeclarations: AGENT_TOOLS.map(
                  (tool): FunctionDeclaration => ({
                    name: tool.name,
                    description: tool.description,
                    parametersJsonSchema: tool.parameters,
                  }),
                ),
              },
            ],
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.ANY,
              },
            },
            maxOutputTokens: 2500,
          },
        }),
      );

      const calls =
        response.candidates?.[0]?.content?.parts
          ?.filter((part) => Boolean(part.functionCall))
          .map((part) => ({
            call: part.functionCall!,
            thoughtSignature: part.thoughtSignature,
          })) ?? [];
      return {
        text: response.text,
        toolCalls: calls.map(({ call, thoughtSignature }, index) => ({
          id: call.id ?? `gemini-${index}`,
          name: call.name ?? '',
          arguments: call.args ?? {},
          thoughtSignature,
        })),
      };
    } catch (error) {
      throw this.toProviderError(error);
    }
  }

  async generateReport(inspectionData: InspectionData): Promise<UXReport> {
    const messages: LlmMessage[] = [
      {
        role: 'system',
        content:
          'You are a senior UI/UX reviewer. Evaluate only the supplied inspection evidence. Produce actionable findings, accurate severity categories, and a score from 0 to 100. Never invent observations not supported by the data.',
      },
      {
        role: 'user',
        content: `Generate the report from this JSON inspection data:\n${JSON.stringify(
          inspectionData,
        )}`,
      },
    ];

    try {
      const client = this.getClient();
      const { systemInstruction, contents } = this.toGeminiMessages(messages);
      const response = await this.withGeminiRetry(() =>
        client.models.generateContent({
          model: this.getModel(),
          contents,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseJsonSchema: REPORT_SCHEMA,
            maxOutputTokens: 4000,
          },
        }),
      );
      const content = this.requireText(response.text);
      const parsed = JSON.parse(content) as UXReport;
      this.validateReport(parsed);
      return parsed;
    } catch (error) {
      throw this.toProviderError(error);
    }
  }

  private getClient(): GoogleGenAI {
    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey: this.requireApiKey(),
      });
    }
    return this.client;
  }

  private requireApiKey(): string {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      throw new ConfigurationError(
        'GEMINI_API_KEY is not configured. Add it to the backend environment and restart the server.',
      );
    }
    return key;
  }

  private getModel(): string {
    const model = process.env.GEMINI_MODEL?.trim();
    if (!model) {
      throw new ConfigurationError(
        'GEMINI_MODEL is not configured. Set it to an eligible Gemini free-tier model.',
      );
    }
    return model;
  }

  private toGeminiMessages(messages: LlmMessage[]): {
    systemInstruction?: string;
    contents: Content[];
  } {
    const systemInstruction = messages.find(
      (message) => message.role === 'system',
    )?.content;
    const contents: Content[] = [];

    for (const message of messages) {
      if (message.role === 'system') {
        continue;
      }
      if (message.role === 'assistant' && message.toolCalls?.length) {
        contents.push({
          role: 'model',
          parts: message.toolCalls.map((call) => ({
            functionCall: {
              id: call.id,
              name: call.name,
              args: call.arguments,
            },
            thoughtSignature: call.thoughtSignature,
          })),
        });
        continue;
      }
      if (message.role === 'tool') {
        const toolCall = messages
          .flatMap((candidate) => candidate.toolCalls ?? [])
          .find((call) => call.id === message.toolCallId);
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                id: message.toolCallId,
                name: toolCall?.name ?? 'unknown',
                response: {
                  output: message.content ?? '',
                },
              },
            },
          ],
        });
        continue;
      }
      contents.push({
        role: message.role === 'user' ? 'user' : 'model',
        parts: [{ text: message.content ?? '' }],
      });
    }

    return { systemInstruction, contents };
  }

  private requireText(content?: string | null): string {
    if (!content) {
      throw new Error('Gemini did not return a report.');
    }
    return content;
  }

  private async withGeminiRetry<T>(
      operation: () => Promise<T>,
    ): Promise<T> {
      const maxAttempts = Math.min(
        5,
        Math.max(
          1,
          Number.parseInt(process.env.GEMINI_MAX_RETRIES ?? '3', 10) || 3,
        ),
      );
      const baseDelayMs = Math.min(
        10_000,
        Math.max(
          250,
          Number.parseInt(
            process.env.GEMINI_RETRY_BASE_MS ?? '1000',
            10,
          ) || 1000,
        ),
      );

      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          return await operation();
        } catch (error) {
          lastError = error;
          if (
            attempt >= maxAttempts ||
            !this.isTransientGeminiError(error)
          ) {
            break;
          }
          const delayMs = baseDelayMs * 2 ** (attempt - 1);
          await new Promise((resolve) =>
            setTimeout(resolve, delayMs),
          );
        }
      }

      throw lastError;
    }

    private isTransientGeminiError(error: unknown): boolean {
      if (!error || typeof error !== 'object') {
        return false;
      }
      const raw = error as {
        status?: number;
        code?: number | string;
        message?: string;
        error?: {
          code?: number | string;
          status?: string;
          message?: string;
        };
      };
      const status =
        raw.status ??
        raw.error?.code ??
        (typeof raw.code === 'number' ? raw.code : undefined);
      const code =
        typeof raw.code === 'string'
          ? raw.code
          : raw.error?.status;
      const message =
        raw.message ??
        raw.error?.message ??
        '';

      return (
        status === 503 ||
        code === 'UNAVAILABLE' ||
        message.toLowerCase().includes('high demand') ||
        message.toLowerCase().includes('temporarily unavailable')
      );
    }

  private toProviderError(error: unknown): Error {
    if (
      error instanceof ConfigurationError ||
      error instanceof ProviderError
    ) {
      return error;
    }
    const raw =
      error && typeof error === 'object'
        ? (error as {
            message?: string;
            code?: string;
            status?: number;
            error?: { code?: string; message?: string };
          })
        : undefined;
    const message =
      raw?.message ??
      raw?.error?.message ??
      (error instanceof Error ? error.message : 'Gemini request failed.');
    return new ProviderError(
      message,
      'gemini',
      raw?.code ?? raw?.error?.code,
      raw?.status,
    );
  }

  private validateReport(report: UXReport): void {
    if (
      !report ||
      typeof report.overallScore !== 'number' ||
      !Array.isArray(report.findings) ||
      !report.website ||
      !report.issueBreakdown ||
      !report.accessibility ||
      !report.responsive
    ) {
      throw new Error('Gemini returned an invalid UI/UX report.');
    }
  }
}
