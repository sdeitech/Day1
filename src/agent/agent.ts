import type Anthropic from '@anthropic-ai/sdk';
import type { Patient } from '../clinic/data.ts';
import { BookingError, type AppointmentStore } from '../clinic/store.ts';
import { buildSystemPrompt } from './prompt.ts';
import {
  TOOLS,
  activityLabel,
  describeGatedAction,
  executeTool,
  isGated,
  type Confirmation,
  type ToolContext,
} from './tools.ts';

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ToolUseBlock = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** The one model call the agent needs; lets tests script the model. */
export interface ModelClient {
  create(params: CreateParams): Promise<Anthropic.Beta.BetaMessage>;
}

export interface Session {
  id: string;
  /** Fixed for the session so the prompt prefix stays cacheable. */
  system: string;
  messages: MessageParam[];
  /** Set while the patient is deciding on a confirmation card. */
  pending: { results: ToolResult[]; queue: ToolUseBlock[] } | null;
}

export interface TurnResult {
  replies: string[];
  activity: string[];
  confirmation: Confirmation | null;
}

export interface AgentOptions {
  model: ModelClient;
  store: AppointmentStore;
  patient: Patient;
  modelId?: string;
  emergencyNumber?: string;
}

const MAX_MODEL_CALLS_PER_TURN = 12;
const DECLINED =
  'The patient declined this on the confirmation card. Nothing was changed. Do not retry; ask what they would like instead.';

export class BookingAgent {
  private readonly model: ModelClient;
  private readonly modelId: string;
  private readonly emergencyNumber: string;
  private readonly patient: Patient;
  private readonly context: ToolContext;

  constructor(options: AgentOptions) {
    this.model = options.model;
    this.modelId = options.modelId ?? 'claude-opus-5-5';
    this.emergencyNumber = options.emergencyNumber ?? '000';
    this.patient = options.patient;
    this.context = { store: options.store, patientId: options.patient.id };
  }

  createSession(id: string): Session {
    return {
      id,
      system: buildSystemPrompt({
        patient: this.patient,
        now: this.context.store.currentTime(),
        timeZone: this.context.store.timeZone,
        emergencyNumber: this.emergencyNumber,
      }),
      messages: [],
      pending: null,
    };
  }

  /** The patient typed a message. */
  async sendMessage(session: Session, text: string): Promise<TurnResult> {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (session.pending) {
      // Typing instead of answering the card counts as declining it.
      const { results, queue } = session.pending;
      content.push(...results, ...queue.map(block => declined(block)));
      session.pending = null;
    }
    content.push({ type: 'text', text });
    session.messages.push({ role: 'user', content });
    return this.run(session, { replies: [], activity: [], confirmation: null });
  }

  /** The patient pressed Confirm or Cancel on the card. */
  async resolveConfirmation(
    session: Session,
    approved: boolean,
  ): Promise<TurnResult> {
    const turn: TurnResult = { replies: [], activity: [], confirmation: null };
    const pending = session.pending;
    const block = pending?.queue.shift();
    if (!pending || !block) {
      throw new BookingError('There is nothing waiting for confirmation.');
    }
    if (approved) {
      const outcome = executeTool(block.name, block.input, this.context);
      pending.results.push(toResult(block, outcome.content, outcome.isError));
      if (!outcome.isError) turn.activity.push(activityLabel(block.name));
    } else {
      pending.results.push(declined(block));
    }
    return this.settle(session, turn);
  }

  /**
   * Either show the next confirmation card, or hand all tool results back to
   * the model in one user message and keep going.
   */
  private async settle(session: Session, turn: TurnResult): Promise<TurnResult> {
    const pending = session.pending;
    if (!pending) return turn;
    while (pending.queue.length > 0) {
      const block = pending.queue[0] as ToolUseBlock;
      try {
        turn.confirmation = describeGatedAction(
          block.name,
          asRecord(block.input),
          this.context,
        );
        return turn;
      } catch (error) {
        if (!(error instanceof BookingError)) throw error;
        // Can't go ahead (slot just taken, bad id…): tell the model, not the patient.
        pending.results.push(toResult(block, error.message, true));
        pending.queue.shift();
      }
    }
    session.messages.push({ role: 'user', content: pending.results });
    session.pending = null;
    return this.run(session, turn);
  }

  private async run(session: Session, turn: TurnResult): Promise<TurnResult> {
    for (let call = 0; call < MAX_MODEL_CALLS_PER_TURN; call += 1) {
      const response = await this.model.create({
        model: this.modelId,
        max_tokens: 16000,
        // If a safety classifier declines a request, the API retries it on a
        // fallback model inside the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        cache_control: { type: 'ephemeral' },
        system: session.system,
        tools: TOOLS,
        messages: session.messages,
      });

      const toolUses = response.content.filter(
        (block): block is ToolUseBlock => block.type === 'tool_use',
      );
      const finishedCleanly =
        response.stop_reason === 'end_turn' ||
        (response.stop_reason === 'tool_use' && toolUses.length > 0);

      if (!finishedCleanly) {
        // Refusal, token limit, etc. Leave the half-finished message out of
        // the history so the conversation stays valid for the next turn.
        turn.replies.push(
          response.stop_reason === 'refusal'
            ? 'Sorry, I can’t help with that request. I can help you book, move or cancel an appointment.'
            : 'Sorry, I couldn’t finish that. Please try again.',
        );
        return turn;
      }

      // Keep the whole content array (thinking blocks included) unchanged.
      session.messages.push({ role: 'assistant', content: response.content });
      for (const block of response.content) {
        if (block.type === 'text' && block.text.trim()) {
          turn.replies.push(block.text.trim());
        }
      }
      if (response.stop_reason === 'end_turn') return turn;

      const results: ToolResult[] = [];
      const queue: ToolUseBlock[] = [];
      for (const block of toolUses) {
        if (isGated(block.name)) {
          queue.push(block);
          continue;
        }
        const outcome = executeTool(block.name, block.input, this.context);
        results.push(toResult(block, outcome.content, outcome.isError));
        if (!outcome.isError) turn.activity.push(activityLabel(block.name));
      }

      if (queue.length > 0) {
        session.pending = { results, queue };
        // Either pauses on a card or, if nothing can go ahead, continues the loop.
        return this.settle(session, turn);
      }
      session.messages.push({ role: 'user', content: results });
    }
    turn.replies.push(
      'That took more steps than expected, so I’ve stopped. Tell me what you’d like to do next.',
    );
    return turn;
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};

const toResult = (
  block: ToolUseBlock,
  content: string,
  isError: boolean,
): ToolResult => ({
  type: 'tool_result',
  tool_use_id: block.id,
  content,
  is_error: isError,
});

const declined = (block: ToolUseBlock): ToolResult =>
  toResult(block, DECLINED, true);
