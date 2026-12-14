import type { Intent, Option, Slots, Task } from '../state/schema.js';
import { optionList, resolveItems, toCatalogEntries } from './common.js';
import { applyAddressDefaults, buildOrderRequest, fulfilmentFields, fulfilmentQuestion } from './orders.js';
import type { DomainContext, DomainModule, NormalizeResult, Question, SearchOutcome, SelectionResult } from './types.js';

const INTENTS = ['PRODUCT_ORDER'] as const satisfies readonly Intent[];

export const productModule: DomainModule = {
  domain: 'PRODUCT',
  intents: INTENTS,
  actionKinds: ['PLACEORDER'],
  searchFields: [],

  requiredFields(task: Task): string[] {
    const s = task.slots;
    const missing: string[] = [];
    if (!s.items || s.items.length === 0 || s.items.some((i) => !i.catalogItemId)) missing.push('items');
    missing.push(...fulfilmentFields(s));
    return missing;
  },

  fieldQuestion(field: string, task: Task, ctx: DomainContext): Question {
    const f = fulfilmentQuestion(field, task, ctx);
    if (f) return f;
    if (field === 'items') return { text: 'Which product would you like, and how many?' };
    return { text: 'Could you tell me a bit more?' };
  },

  async normalize(task: Task, ctx: DomainContext): Promise<NormalizeResult> {
    const slots: Slots = { ...task.slots };
    const issues: NormalizeResult['issues'] = [];
    applyAddressDefaults(slots, ctx);
    const pending = (slots.items ?? []).filter((i) => !i.catalogItemId || i.requestedOptions?.length);
    if (pending.length) {
      // Candidate products are fetched from the backend inventory per requested item; matching is deterministic.
      const catalogMap = new Map<string, ReturnType<typeof toCatalogEntries>[number]>();
      for (const e of task.catalog) catalogMap.set(e.id, e);
      for (const item of pending) {
        const found = await ctx.tools.checkProductInventory.run({ query: item.name });
        for (const e of toCatalogEntries(found)) catalogMap.set(e.id, e);
      }
      const catalog = [...catalogMap.values()];
      const r = resolveItems(slots.items ?? [], catalog, 'in our products');
      slots.items = r.items;
      issues.push(...r.issues);
      return { slots, issues, catalog };
    }
    return { slots, issues, catalog: task.catalog };
  },

  async search(task: Task, field: string, ctx: DomainContext): Promise<SearchOutcome> {
    // Only used to show products when the user explicitly asks to browse; not part of requiredFields.
    const found = await ctx.tools.checkProductInventory.run({ query: task.slots.productQuery });
    const options: Option[] = found.map((p) => ({
      id: p.id,
      title: p.name,
      subtitle: p.inStock ? (p.stockQuantity != null ? `${p.stockQuantity} in stock` : 'in stock') : 'out of stock',
      price: p.unitPrice,
      data: { catalogItemId: p.id },
    }));
    return {
      field, kind: 'PRODUCTS', title: 'Products', selectable: false, options, catalog: toCatalogEntries(found),
      message: options.length ? `Here is what I found.\n${optionList(options)}\nTell me which product and how many you would like.` : "I couldn't find matching products.",
    };
  },

  applySelection(): SelectionResult {
    return { slots: {} };
  },

  async prepare(task: Task, ctx: DomainContext) {
    return ctx.tools.prepareOrder.run(buildOrderRequest(task, 'Product', ctx));
  },
};
