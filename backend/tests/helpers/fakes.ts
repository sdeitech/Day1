import type { InputItem, LLMProvider, LLMRequest, LLMResponse } from "../../src/agents/llm-provider.js";

let counter = 0;
export const call = (name: string, args: Record<string, unknown> = {}): InputItem =>
  ({ type: "function_call", call_id: `call_${++counter}`, name, arguments: JSON.stringify(args) }) as InputItem;
export const toolStep = (...calls: InputItem[]): LLMResponse => ({ output: calls, outputText: "" });
export const textStep = (text: string): LLMResponse => ({ output: [{ role: "assistant", content: text }], outputText: text });

/**
 * A scripted stand-in for the model: returns pre-programmed responses in order
 * and records every request, so tests can assert exactly what the agent sent.
 */
export class ScriptedProvider implements LLMProvider {
  readonly name = "scripted";
  readonly requests: LLMRequest[] = [];
  private readonly steps: Array<LLMResponse | ((req: LLMRequest) => LLMResponse) | Error>;

  constructor(steps: Array<LLMResponse | ((req: LLMRequest) => LLMResponse) | Error>) {
    this.steps = [...steps];
  }

  async createResponse(request: LLMRequest): Promise<LLMResponse> {
    this.requests.push(structuredClone(request));
    const step = this.steps.shift();
    if (!step) throw new Error("ScriptedProvider ran out of steps");
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step(request) : step;
  }

  /** Parsed function_call_output payloads in the most recent request. */
  lastToolOutputs(): Array<{ ok: boolean; data?: any; error?: { code: string; message: string } }> {
    const last = this.requests[this.requests.length - 1];
    return (last?.input ?? [])
      .filter((i) => (i as { type?: string }).type === "function_call_output")
      .map((i) => JSON.parse((i as { output: string }).output));
  }

  remainingSteps(): number {
    return this.steps.length;
  }
}
