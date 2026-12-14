import type { RestaurantDto, TableSlotDto } from '../services/backendTypes.js';
import type { Intent, Option, Slots, Task } from '../state/schema.js';
import { describeFilter, hasTimeFilter, normalizeWhen, timeFilter, tokens } from './common.js';
import type { DomainContext, DomainModule, NormalizeResult, Question, SearchOutcome, SelectionResult } from './types.js';

const INTENTS = ['BOOK_RESTAURANT_TABLE', 'CHECK_TABLE_AVAILABILITY'] as const satisfies readonly Intent[];

function restaurantOption(r: RestaurantDto): Option {
  const modes = [r.acceptsPickup ? 'pickup' : '', r.acceptsDelivery ? 'delivery' : ''].filter(Boolean).join(' / ');
  return {
    id: r.id,
    title: r.name,
    subtitle: [r.cuisine, r.address].filter(Boolean).join(' - ') || undefined,
    meta: r.opensAt && r.closesAt ? `Open ${r.opensAt}-${r.closesAt}${modes ? ' | ' + modes : ''}` : modes || undefined,
    data: { restaurantId: r.id, restaurantName: r.name },
  };
}

function tableOption(t: TableSlotDto): Option {
  return {
    id: `${t.tableId}|${t.startUtc}`,
    title: t.localDisplay,
    subtitle: `${t.restaurantName} - ${t.tableLabel} (seats ${t.capacity})`,
    data: { tableId: t.tableId, startUtc: t.startUtc, localDisplay: t.localDisplay },
  };
}

export const restaurantModule: DomainModule = {
  domain: 'RESTAURANT',
  intents: INTENTS,
  actionKinds: ['BOOKTABLE'],
  searchFields: ['restaurant', 'table'],

  requiredFields(task: Task): string[] {
    const s = task.slots;
    const missing: string[] = [];
    if (!s.restaurantId) missing.push('restaurant');
    if (!s.partySize) missing.push('partySize');
    if (!s.date) missing.push('date');
    if (!hasTimeFilter(s)) missing.push('time');
    if (!(s.tableId && s.startUtc)) missing.push('table');
    return missing;
  },

  fieldQuestion(field: string): Question {
    switch (field) {
      case 'partySize':
        return { text: 'How many people will be dining?' };
      case 'date':
        return { text: 'Which date would you like to reserve? For example "tomorrow" or "Saturday".' };
      case 'time':
        return { text: 'What time would you like? For example "7:30 PM", "after 8 PM" or "evening".' };
      case 'restaurant':
        return { text: 'Which restaurant would you like?' };
      default:
        return { text: 'Could you tell me a bit more?' };
    }
  },

  async normalize(task: Task, ctx: DomainContext): Promise<NormalizeResult> {
    const slots: Slots = { ...task.slots };
    const issues = normalizeWhen(slots, ctx);
    // Tool calls only after date/time were accepted.
    if (issues.length === 0 && slots.restaurantName && !slots.restaurantId) {
      const list = await ctx.tools.getRestaurantAvailability.run({ query: slots.restaurantName });
      const wanted = tokens(slots.restaurantName).join(' ');
      const exact = list.filter((r) => tokens(r.name).join(' ') === wanted);
      const pick = exact.length === 1 ? exact[0] : list.length === 1 ? list[0] : undefined;
      if (pick) {
        slots.restaurantId = pick.id;
        slots.restaurantName = pick.name;
      } else {
        delete slots.restaurantName;
        issues.push({
          field: 'restaurant',
          message: list.length === 0 ? "I couldn't find a restaurant with that name." : 'Several restaurants match that name.',
        });
      }
    }
    return { slots, issues };
  },

  async search(task: Task, field: string, ctx: DomainContext): Promise<SearchOutcome> {
    const s = task.slots;
    if (field === 'restaurant') {
      const list = await ctx.tools.getRestaurantAvailability.run({});
      const options = list.map(restaurantOption);
      return {
        field, kind: 'RESTAURANTS', title: 'Restaurants', selectable: true, options,
        message: options.length ? 'Which restaurant would you like?' : 'No restaurants are available right now.',
      };
    }
    if (field === 'table') {
      const res = await ctx.tools.getAvailableTables.run({
        restaurantId: s.restaurantId!, date: s.date!, partySize: s.partySize!, ...timeFilter(s),
      });
      const options = res.slots.map(tableOption);
      if (options.length === 0) {
        const filter = describeFilter(s);
        return {
          field, kind: 'TABLE_SLOTS', title: 'Available tables', selectable: true, options: [],
          clearSlots: ['after', 'before', 'timePreference'],
          message: `${res.note ?? 'No tables are free then.'} (${s.date}${filter ? ', ' + filter : ''}). Would you like to try another time or date?`,
        };
      }
      return {
        field, kind: 'TABLE_SLOTS', title: `Available tables on ${res.date}`, selectable: true, options,
        message: `Here are the free tables for ${s.partySize} on ${res.date}. Which time suits you?`,
      };
    }
    throw new Error(`restaurant: cannot search field ${field}`);
  },

  applySelection(task: Task, option: Option): SelectionResult {
    const d = (option.data ?? {}) as Record<string, string>;
    if (task.optionsField === 'restaurant') {
      return { slots: { restaurantId: d.restaurantId, restaurantName: d.restaurantName } };
    }
    return {
      slots: { tableId: d.tableId, startUtc: d.startUtc, slotLabel: d.localDisplay },
      intent: task.intent === 'CHECK_TABLE_AVAILABILITY' ? 'BOOK_RESTAURANT_TABLE' : undefined,
    };
  },

  async prepare(task: Task, ctx: DomainContext) {
    const s = task.slots;
    return ctx.tools.prepareTable.run({
      restaurantId: s.restaurantId!,
      startUtc: s.startUtc!,
      partySize: s.partySize!,
      specialRequests: s.specialInstructions,
    });
  },
};
