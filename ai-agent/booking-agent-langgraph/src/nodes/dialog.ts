import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { optionList } from '../domains/common.js';
import type { Issue } from '../domains/types.js';
import { ToolError } from '../services/errors.js';
import type { Option, OptionItemUi, Slots, Task, UiPayload } from '../state/schema.js';
import { SELECTABLE_KINDS } from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { domainContext, reply, resetTaskKeepingProfile, toolErrorResponse, type Deps } from './context.js';

const FIELD_ALIASES: Record<string, string> = { time: 'timePreference' };

function sameField(a: string, b: string): boolean {
  return (FIELD_ALIASES[a] ?? a) === (FIELD_ALIASES[b] ?? b);
}

export function toUiItems(options: Option[]): OptionItemUi[] {
  return options.map((o) => {
    const item: OptionItemUi = { id: o.id, title: o.title };
    if (o.subtitle) item.subtitle = o.subtitle;
    if (o.meta) item.meta = o.meta;
    if (o.price !== undefined) item.price = o.price;
    return item;
  });
}

function optionsPayload(task: Task, title: string): UiPayload | undefined {
  if (!task.optionsKind || task.options.length === 0) return undefined;
  return { type: 'options', kind: task.optionsKind, title, items: toUiItems(task.options), selectable: SELECTABLE_KINDS[task.optionsKind] };
}

function issuesText(issues: Issue[]): string {
  return issues.map((i) => i.message).join(' ');
}

/** Decides the next step: ask a field, search, ask for confirmation, or finish a read-only request. */
export function checkMissingInformation(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const task = state.task;
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module || !task.intent) return { nextStep: 'respond' };
    const missing = module.requiredFields(task);
    if (missing.length === 0) {
      return { nextStep: module.isReadOnly?.(task.intent) ? 'read' : 'confirm', nextField: null };
    }
    const field = missing[0]!;
    if (module.searchFields.includes(field)) {
      const shown = task.optionsField === field && task.options.length > 0;
      return { nextStep: shown ? 'ask' : 'search', nextField: field };
    }
    return { nextStep: 'ask', nextField: field };
  };
}

/** Asks ONLY for the next missing field (one question per turn), or re-presents the options already on screen. */
export function askClarification(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    const field = state.nextField;
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module || !field) return { response: reply('What would you like to do?') };
    const issues = state.issues;
    const prefix = issuesText(issues);

    if (task.optionsField === field && task.options.length > 0) {
      const text = [prefix, 'Please choose one of the options below (you can tap one or type its number).', optionList(task.options)].filter(Boolean).join('\n');
      return {
        task: { ...task, awaiting: field, stage: SELECTABLE_KINDS[task.optionsKind ?? 'MENU'] ? 'selecting' : 'collecting' },
        response: reply(text, optionsPayload(task, 'Options')),
      };
    }

    const q = module.fieldQuestion(field, task, domainContext(deps, state, config));
    const issueCoversField = issues.some((i) => sameField(i.field, field));
    const text = issueCoversField ? prefix : [prefix, q.text].filter(Boolean).join(' ');
    const slots: Slots = { ...task.slots, ...(q.sets ?? {}) };
    return {
      task: { ...task, slots, awaiting: field, stage: 'collecting' },
      response: reply(text),
    };
  };
}

export function searchAvailability(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    const field = state.nextField;
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module?.search || !field) return { nextStep: 'respond', response: reply("Sorry, I can't look that up right now.") };
    try {
      const out = await module.search(task, field, domainContext(deps, state, config));
      const slots: Slots = { ...task.slots };
      for (const k of out.clearSlots ?? []) delete slots[k];
      const hasOptions = out.options.length > 0;
      const next: Task = {
        ...task,
        slots,
        options: out.options,
        optionsField: hasOptions ? field : null,
        optionsKind: hasOptions ? out.kind : null,
        catalog: out.catalog ?? task.catalog,
        awaiting: out.endTask ? null : out.clearSlots?.includes('date') ? 'date' : field,
        stage: out.endTask ? 'idle' : hasOptions && out.selectable ? 'selecting' : 'collecting',
        suggestedDate: out.nextAvailableDate ?? null,
        selected: null,
        intent: out.endTask ? null : task.intent,
        domain: out.endTask ? null : task.domain,
      };
      return {
        task: out.endTask ? resetTaskKeepingProfile(task) : next,
        searchInfo: { kind: out.kind, title: out.title, message: out.message, selectable: out.selectable, empty: !hasOptions },
        nextStep: 'ask',
      };
    } catch (e) {
      if (e instanceof ToolError) deps.logger.warn({ code: e.code, field, sessionId: state.sessionId }, 'search failed');
      return {
        response: toolErrorResponse(e, 'that search'),
        nextStep: 'respond',
        errors: [e instanceof Error ? e.message : String(e)],
      };
    }
  };
}

/** Turns the stored options into the reply + options payload. Everything shown comes from tool results. */
export function generateOptions() {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const info = state.searchInfo;
    const task = state.task;
    const prefix = issuesText(state.issues);
    if (!info) return { response: reply(prefix || 'What would you like to do?') };
    const list = task.options.length && info.kind !== 'MENU' ? `\n${optionList(task.options)}` : '';
    const text = [prefix, info.message].filter(Boolean).join(' ') + list;
    return { response: reply(text, optionsPayload(task, info.title)) };
  };
}

/** A selection can only pick an id that is in task.options. Anything else is rejected without side effects. */
export function applySelection(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const task = state.task;
    const id = state.selectionId;
    const option = id ? task.options.find((o) => o.id === id) : undefined;
    if (!option) {
      deps.logger.warn({ sessionId: state.sessionId }, 'selection rejected: id not in current options');
      const text = task.options.length
        ? `That choice isn't one of the available options. ${'Please pick one of these:'}\n${optionList(task.options)}`
        : "I don't have any options to choose from right now. What would you like to do?";
      return {
        selectionId: null,
        nextStep: 'respond',
        response: reply(text, optionsPayload(task, 'Options')),
      };
    }
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module?.applySelection) return { selectionId: null, nextStep: 'respond', response: reply("I can't select that right now.") };
    const res = module.applySelection(task, option);
    const slots: Slots = { ...task.slots };
    for (const [k, v] of Object.entries(res.slots)) {
      if (v !== undefined) (slots as Record<string, unknown>)[k] = v;
    }
    const restaurantChanged = slots.restaurantId !== task.slots.restaurantId;
    const next: Task = {
      ...task,
      slots,
      intent: res.intent ?? task.intent,
      options: [],
      optionsField: null,
      optionsKind: null,
      catalog: restaurantChanged ? [] : task.catalog,
      selected: { id: option.id, title: option.title },
      awaiting: null,
      suggestedDate: null,
      stage: 'collecting',
      pendingActionId: null,
      pendingKind: null,
    };
    // After a doctor/specialty selection etc. the time preference has effectively been answered when upgrading to booking.
    if (res.intent === 'BOOK_CLINIC_APPOINTMENT' || res.intent === 'BOOK_RESTAURANT_TABLE') next.slots.timeAsked = true;
    return { task: next, baseline: slots, selectionId: null, issues: [], nextStep: 'continue' };
  };
}
