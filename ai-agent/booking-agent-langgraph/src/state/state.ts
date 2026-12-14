import { Annotation } from '@langchain/langgraph';
import type { Issue } from '../domains/types.js';
import {
  emptyTask,
  type AgentResponse, type ConfirmationInput, type Decision, type IntentResult, type Profile, type Slots, type Task, type Turn,
} from './schema.js';

const last = <T>(init: () => T) => Annotation<T>({ reducer: (_prev, next) => next, default: init });

export type NextStep = 'continue' | 'ask' | 'search' | 'confirm' | 'read' | 'respond';

export interface SearchInfo {
  kind: string;
  title: string;
  message: string;
  selectable: boolean;
  empty: boolean;
}

export interface Flags {
  injection: 'none' | 'low' | 'high';
  injectionReasons: string[];
  emergency: boolean;
}

/**
 * Graph state. The user's access token is deliberately NOT part of it: it travels in config.configurable
 * (not persisted by checkpointers). Checkpoint metadata only copies primitive configurable values, so the
 * request context is passed as an object.
 */
export const AgentAnnotation = Annotation.Root({
  sessionId: last<string>(() => ''),
  timeZoneId: last<string>(() => 'UTC'),
  nowIso: last<string>(() => new Date(0).toISOString()),
  profile: last<Profile>(() => ({})),
  summary: last<string>(() => ''),
  recent: last<Turn[]>(() => []),
  history: last<Turn[]>(() => []),
  idleExpired: last<boolean>(() => false),
  userMessage: last<string>(() => ''),
  selectionId: last<string | null>(() => null),
  confirmation: last<ConfirmationInput | null>(() => null),
  intent: last<IntentResult | null>(() => null),
  task: last<Task>(() => emptyTask()),
  response: last<AgentResponse>(() => ({ reply: '' })),
  issues: last<Issue[]>(() => []),
  errors: last<string[]>(() => []),
  retries: last<number>(() => 0),
  escalated: last<boolean>(() => false),
  flags: last<Flags>(() => ({ injection: 'none', injectionReasons: [], emergency: false })),
  nextStep: last<NextStep>(() => 'respond'),
  nextField: last<string | null>(() => null),
  searchInfo: last<SearchInfo | null>(() => null),
  decision: last<Decision | null>(() => null),
  /** Slots before this turn's changes; used to detect corrections that invalidate options. */
  baseline: last<Slots | null>(() => null),
});

export type AgentState = typeof AgentAnnotation.State;
export type AgentUpdate = typeof AgentAnnotation.Update;
