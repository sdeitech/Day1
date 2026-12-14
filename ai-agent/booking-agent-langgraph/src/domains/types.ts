import type { DateTime } from 'luxon';
import type { PendingActionDto } from '../services/backendTypes.js';
import type { Tools } from '../tools/index.js';
import type { Domain, Intent, Option, OptionKind, Profile, Slots, Task, CatalogEntry } from '../state/schema.js';

export interface DomainContext {
  tools: Tools;
  /** Current time in the user's zone. */
  now: DateTime;
  tz: string;
  profile: Profile;
}

/** A problem with what the user said, phrased for the user. */
export interface Issue {
  field: string;
  message: string;
}

export interface NormalizeResult {
  slots: Slots;
  issues: Issue[];
  catalog?: CatalogEntry[];
}

export interface SearchOutcome {
  field: string;
  kind: OptionKind;
  title: string;
  /** Text shown with the options (or instead of them when empty). */
  message: string;
  options: Option[];
  selectable: boolean;
  nextAvailableDate?: string | null;
  /** Slots to drop because the search proved them unusable (e.g. a date with no availability). */
  clearSlots?: (keyof Slots)[];
  /** True when there is nothing more to do for this task (e.g. no appointments to cancel). */
  endTask?: boolean;
  catalog?: CatalogEntry[];
}

export interface Question {
  text: string;
  /** Slot changes to remember that the question was asked (ask-once fields). */
  sets?: Partial<Slots>;
}

export interface SelectionResult {
  slots: Partial<Slots>;
  /** Selecting from a read-only listing can upgrade the task, e.g. availability -> booking. */
  intent?: Intent;
}

/**
 * A pluggable domain. The graph only talks to this interface, so a new domain is added by writing a module
 * and registering it in registry.ts: no node or edge changes.
 */
export interface DomainModule {
  readonly domain: Domain;
  readonly intents: readonly Intent[];
  /** Backend pending-action kinds (upper case, as returned by prepare) this module creates. */
  readonly actionKinds: readonly string[];
  /** Fields that are satisfied by searching/listing (options) instead of asking. */
  readonly searchFields: readonly string[];
  /** Missing fields in the order they should be asked. */
  requiredFields(task: Task): string[];
  fieldQuestion(field: string, task: Task, ctx: DomainContext): Question;
  /** Resolves raw phrases, applies profile defaults and validates. No tool calls when a date/time issue exists. */
  normalize(task: Task, ctx: DomainContext): Promise<NormalizeResult>;
  search?(task: Task, field: string, ctx: DomainContext): Promise<SearchOutcome>;
  applySelection?(task: Task, option: Option): SelectionResult;
  prepare?(task: Task, ctx: DomainContext): Promise<PendingActionDto>;
  isReadOnly?(intent: Intent): boolean;
}
