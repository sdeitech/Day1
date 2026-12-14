import { z } from 'zod';
import type { BackendPort } from '../services/backendTypes.js';
import { readTool, type ToolRuntime } from './define.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function restaurantTools(b: BackendPort, rt: ToolRuntime) {
  return {
    getRestaurantAvailability: readTool(
      rt, 'GetRestaurantAvailability', 'Restaurants (with opening hours) matching a query.',
      z.object({ query: z.string().optional() }),
      (i) => b.listRestaurants(i.query),
    ),
    getAvailableTables: readTool(
      rt, 'GetAvailableTables', 'Free table slots for a party on a date.',
      z.object({
        restaurantId: z.string(), date: isoDate, partySize: z.number().int().min(1).max(200),
        timePreference: z.enum(['MORNING', 'AFTERNOON', 'EVENING']).optional(),
        after: z.string().regex(/^\d{2}:\d{2}$/).optional(), before: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      }),
      (i) => b.searchTableSlots({ domain: 'RESTAURANT', ...i }),
    ),
    getFoodMenu: readTool(rt, 'GetFoodMenu', 'Menu of a restaurant.', z.object({ restaurantId: z.string() }), (i) => b.getMenu(i.restaurantId)),
    getDeliveryOptions: readTool(
      rt, 'GetDeliveryOptions', 'Delivery/pickup availability for a restaurant and postal code.',
      z.object({ restaurantId: z.string(), postalCode: z.string().optional() }),
      (i) => b.getDeliveryOptions(i.restaurantId, i.postalCode),
    ),
  };
}
