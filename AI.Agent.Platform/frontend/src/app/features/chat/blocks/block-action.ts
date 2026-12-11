import { ConfirmationDecision } from '../../../core/models';

/** Actions a block can request from the chat; the chat page decides how to execute them. */
export type BlockAction =
  | { kind: 'send'; text: string }
  | { kind: 'decision'; confirmationId: string; decision: ConfirmationDecision };

/** Normalizes `data.items` to an array regardless of payload shape. */
export function itemsOf<T>(data: unknown): T[] {
  if (data && typeof data === 'object' && 'items' in data) {
    const items = (data as { items: unknown }).items;
    return Array.isArray(items) ? (items as T[]) : [];
  }
  return [];
}

/** Narrows block data to a typed partial object (never null). */
export function dataOf<T extends object>(data: unknown): Partial<T> {
  return data && typeof data === 'object' ? (data as Partial<T>) : {};
}
