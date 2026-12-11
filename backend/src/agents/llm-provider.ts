import OpenAI from "openai";
import type { ResponseInputItem, Tool } from "openai/resources/responses/responses";
import { createOpenAIClient, openAIConfig } from "../config/openai.js";
import { logger } from "../config/logger.js";
import type { FunctionToolSpec } from "../tools/registry.js";
import { AppError } from "../utils/errors.js";

export type InputItem = ResponseInputItem;

export interface FunctionCallItem {
  type: "function_call";
  call_id: string;
  name: string;
  arguments: string;
}

export interface LLMRequest {
  instructions: string;
  input: InputItem[];
  tools: FunctionToolSpec[];
}

export interface LLMResponse {
  /** Raw output items; they are appended back into `input` on the next step. */
  output: InputItem[];
  outputText: string;
}

/** Anything that can play the model's role in the agent loop (OpenAI, local mock, test fakes). */
export interface LLMProvider {
  readonly name: string;
  createResponse(request: LLMRequest): Promise<LLMResponse>;
}

export function isFunctionCall(item: unknown): item is FunctionCallItem {
  return typeof item === "object" && item !== null && (item as { type?: unknown }).type === "function_call";
}

/** OpenAI Responses API with function calling (`client.responses.create`). */
export class OpenAIResponsesProvider implements LLMProvider {
  readonly name = "openai";

  constructor(
    private readonly client: OpenAI = createOpenAIClient(),
    private readonly model: string = openAIConfig.model,
  ) {}

  async createResponse(request: LLMRequest): Promise<LLMResponse> {
    try {
      const response = await this.client.responses.create({
        model: this.model,
        instructions: request.instructions,
        input: request.input,
        tools: request.tools as Tool[],
        tool_choice: "auto",
        parallel_tool_calls: true,
      });
      return { output: response.output as InputItem[], outputText: response.output_text ?? "" };
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        logger.error({ status: error.status, code: error.code, type: error.type }, "OpenAI API error");
        const status = error.status === 429 ? 503 : 502;
        throw new AppError("AI_PROVIDER_ERROR", "The AI assistant is temporarily unavailable. Please try again in a moment.", status);
      }
      logger.error({ err: error }, "OpenAI request failed");
      throw new AppError("AI_PROVIDER_ERROR", "The AI assistant is temporarily unavailable. Please try again in a moment.", 502);
    }
  }
}
