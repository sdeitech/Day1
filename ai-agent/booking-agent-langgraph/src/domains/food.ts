import type { OrderDto, RestaurantDto } from '../services/backendTypes.js';
import type { Intent, Option, Slots, Task } from '../state/schema.js';
import { formatMoney, mergeItems, optionList, resolveItems, toCatalogEntries } from './common.js';
import { applyAddressDefaults, buildOrderRequest, checkDelivery, fulfilmentFields, fulfilmentQuestion } from './orders.js';
import type { DomainContext, DomainModule, NormalizeResult, Question, SearchOutcome, SelectionResult } from './types.js';

const INTENTS = ['ORDER_FOOD', 'MODIFY_FOOD_ORDER', 'CANCEL_ORDER', 'TRACK_ORDER'] as const satisfies readonly Intent[];

const CANCELLABLE = new Set(['PENDING', 'CONFIRMED']);

function restaurantOption(r: RestaurantDto): Option {
  const modes = [r.acceptsPickup ? 'pickup' : '', r.acceptsDelivery ? 'delivery' : ''].filter(Boolean).join(' / ');
  return {
    id: r.id,
    title: r.name,
    subtitle: [r.cuisine, r.address].filter(Boolean).join(' - ') || undefined,
    meta: modes || undefined,
    data: { restaurantId: r.id, restaurantName: r.name },
  };
}

export function orderOption(o: OrderDto): Option {
  return {
    id: o.id,
    title: `${o.reference} - ${o.status}`,
    subtitle: `${o.restaurantName ?? 'Product order'} - total ${formatMoney(o.total, o.currency)}`,
    meta: o.createdAtUtc ?? undefined,
    price: o.total,
    data: { orderId: o.id, reference: o.reference, status: o.status },
  };
}

export const foodModule: DomainModule = {
  domain: 'FOOD_ORDER',
  intents: INTENTS,
  actionKinds: ['PLACEORDER', 'CANCELORDER'],
  searchFields: ['restaurant', 'items', 'order'],

  isReadOnly: (intent) => intent === 'TRACK_ORDER',

  requiredFields(task: Task): string[] {
    const s = task.slots;
    switch (task.intent) {
      case 'ORDER_FOOD':
      case 'MODIFY_FOOD_ORDER': {
        const missing: string[] = [];
        if (!s.restaurantId) missing.push('restaurant');
        if (!s.items || s.items.length === 0 || s.items.some((i) => !i.catalogItemId)) missing.push('items');
        missing.push(...fulfilmentFields(s));
        return missing;
      }
      case 'CANCEL_ORDER':
      case 'TRACK_ORDER':
        return s.orderId || (task.intent === 'TRACK_ORDER' && s.orderReference) ? [] : ['order'];
      default:
        return [];
    }
  },

  fieldQuestion(field: string, task: Task, ctx: DomainContext): Question {
    const f = fulfilmentQuestion(field, task, ctx);
    if (f) return f;
    switch (field) {
      case 'items':
        return { text: 'What would you like to order? For example "2 margherita pizzas and a coke".' };
      case 'restaurant':
        return { text: 'Which restaurant would you like to order from?' };
      case 'order':
        return { text: 'Which order do you mean? You can also give me the order reference (like ORD-1234).' };
      default:
        return { text: 'Could you tell me a bit more?' };
    }
  },

  async normalize(task: Task, ctx: DomainContext): Promise<NormalizeResult> {
    const slots: Slots = { ...task.slots };
    const issues = [] as NormalizeResult['issues'];
    let catalog = task.catalog;
    if (task.intent === 'ORDER_FOOD' || task.intent === 'MODIFY_FOOD_ORDER') {
      applyAddressDefaults(slots, ctx);
      if (slots.restaurantName && !slots.restaurantId) {
        const list = await ctx.tools.getRestaurantAvailability.run({ query: slots.restaurantName });
        const pick = list.length === 1 ? list[0] : list.find((r) => r.name.toLowerCase() === slots.restaurantName!.toLowerCase());
        if (pick) {
          slots.restaurantId = pick.id;
          slots.restaurantName = pick.name;
        } else {
          delete slots.restaurantName;
          issues.push({ field: 'restaurant', message: list.length === 0 ? "I couldn't find a restaurant with that name." : 'Several restaurants match that name.' });
        }
      }
      const needsMatching = (slots.items ?? []).some((i) => !i.catalogItemId || i.requestedOptions?.length);
      if (slots.restaurantId && needsMatching) {
        if (catalog.length === 0) catalog = toCatalogEntries(await ctx.tools.getFoodMenu.run({ restaurantId: slots.restaurantId }));
        const r = resolveItems(slots.items ?? [], catalog, 'on the menu');
        slots.items = r.items;
        issues.push(...r.issues);
      }
      issues.push(...(await checkDelivery(slots, ctx)));
    }
    return { slots, issues, catalog };
  },

  async search(task: Task, field: string, ctx: DomainContext): Promise<SearchOutcome> {
    const s = task.slots;
    switch (field) {
      case 'restaurant': {
        const list = await ctx.tools.getRestaurantAvailability.run({});
        const options = list.map(restaurantOption);
        return {
          field, kind: 'RESTAURANTS', title: 'Restaurants', selectable: true, options,
          message: options.length ? 'Which restaurant would you like to order from?' : 'No restaurants are available right now.',
        };
      }
      case 'items': {
        const menu = await ctx.tools.getFoodMenu.run({ restaurantId: s.restaurantId! });
        const catalog = toCatalogEntries(menu);
        const options: Option[] = menu.map((m) => ({
          id: m.id,
          title: m.name,
          subtitle: [m.category, m.inStock ? undefined : 'out of stock'].filter(Boolean).join(' - ') || undefined,
          price: m.unitPrice,
          data: { catalogItemId: m.id },
        }));
        const text = options.length ? `\n${optionList(options, 15)}` : '';
        return {
          field, kind: 'MENU', title: 'Menu', selectable: false, options, catalog,
          message: options.length
            ? `Here is the menu.${text}\nTell me what you would like, for example "2 margherita pizzas and a coke".`
            : 'This restaurant has no menu items available right now.',
        };
      }
      case 'order': {
        const orders = await ctx.tools.listMyOrders.run({});
        const eligible = task.intent === 'CANCEL_ORDER' ? orders.filter((o) => CANCELLABLE.has(o.status.toUpperCase())) : orders;
        const options = eligible.slice(0, 10).map(orderOption);
        if (options.length === 0) {
          return {
            field, kind: 'ORDERS', title: 'Your orders', selectable: true, options: [], endTask: true,
            message: task.intent === 'CANCEL_ORDER' ? "You don't have any orders that can still be cancelled." : "You don't have any orders yet.",
          };
        }
        const verb = task.intent === 'CANCEL_ORDER' ? 'cancel' : 'track';
        return {
          field, kind: 'ORDERS', title: 'Your orders', selectable: true, options,
          message: `Which order would you like to ${verb}?`,
        };
      }
      default:
        throw new Error(`food: cannot search field ${field}`);
    }
  },

  applySelection(task: Task, option: Option): SelectionResult {
    const d = (option.data ?? {}) as Record<string, string>;
    switch (task.optionsField) {
      case 'restaurant':
        return { slots: { restaurantId: d.restaurantId, restaurantName: d.restaurantName } };
      case 'order':
        return { slots: { orderId: d.orderId, orderReference: d.reference } };
      default:
        return { slots: {} };
    }
  },

  async prepare(task: Task, ctx: DomainContext) {
    if (task.intent === 'CANCEL_ORDER') return ctx.tools.prepareCancelOrder.run({ orderId: task.slots.orderId! });
    return ctx.tools.prepareOrder.run(buildOrderRequest(task, 'Food', ctx));
  },
};

export { mergeItems };
