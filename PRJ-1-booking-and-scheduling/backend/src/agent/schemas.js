import { z } from 'zod';

// The fixed answer box the intent step must fill in. Code reads it, so it must be data, not prose.
const nullableText = z.string().nullable();

export const TaskSpec = z.object({
  lane: z.enum(['clinic', 'flowers']),
  action: z.enum(['book', 'cancel', 'reschedule', 'order']),
  details: z.object({
    reason: nullableText, // clinic: why the visit
    dateText: nullableText, // the person's own words: "Thursday morning"
    occasion: nullableText, // flowers
    recipient: nullableText, // flowers
    postcode: nullableText,
    address: nullableText,
  }),
});

// What a message that is not a booking or an order is about. The words of the answer come from code (knowledge.js), never from the model.
export const TOPICS = [
  'greeting', 'how_are_you', 'thanks', 'goodbye', 'identity', 'help', 'human',
  'clinic_hours', 'clinic_services', 'flower_catalog', 'flower_delivery', 'hours', 'cancellation', 'payment', 'my_bookings', 'order_change',
  'medical_advice', 'off_topic',
];

// This is the shape the model is asked to fill in.
export const IntentResult = z.object({
  intent: z.enum(['appointment', 'flowers', 'info', 'chitchat', 'other', 'unclear', 'urgent']),
  confidence: z.number(),
  topic: z.enum(TOPICS).nullable(), // for info, chitchat and other; null for a booking or an order
  tasks: z.array(TaskSpec).max(5),
});

// This is what the agent accepts: the same, but a missing topic reads as null, so older answers still parse.
export const IntentInput = IntentResult.extend({ topic: z.enum(TOPICS).nullable().default(null) });

export const PAGES = ['clinic', 'shop', 'other'];
