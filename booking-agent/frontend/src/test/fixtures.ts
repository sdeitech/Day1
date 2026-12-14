import { vi } from 'vitest'
import type { Booking, ChatResponse, ConfirmationCard } from '../types'

export const card: ConfirmationCard = {
  booking_id: 1,
  reference: 'BK-ABCDE12345',
  domain: 'flower',
  title: 'Flower delivery for Priya',
  lines: [
    'Item: 12 x Red Roses - Classic Bunch',
    'Recipient: Priya',
    'Delivery date: 2030-01-01',
    'Delivery address: 42 MG Road, Bengaluru 560038',
    'Provider: TEST PROVIDER (simulated - nothing real is booked or charged)',
  ],
  total_amount: '1440.00',
  currency: 'INR',
  confirmation_hash: 'a'.repeat(64),
  expires_at: '2030-01-01T10:00:00Z',
  provider_name: 'TEST PROVIDER',
  requires_explicit_click: true,
}

export const flowerBooking: Booking = {
  id: 1,
  reference: 'BK-ABCDE12345',
  domain: 'flower',
  status: 'confirmed',
  details: {
    quantity: 12,
    product_name: 'Red Roses - Classic Bunch',
    recipient_name: 'Priya',
    delivery_address: '42 MG Road, Bengaluru 560038',
    delivery_date: '2030-01-01',
  },
  total_amount: '1440.00',
  currency: 'INR',
  provider_name: 'TEST PROVIDER',
  provider_ref: 'TP-FLO-ABC123',
  needs_attention_reason: null,
  created_at: '2030-01-01T09:00:00Z',
  updated_at: '2030-01-01T09:00:00Z',
  items: [],
  events: [{ id: 1, event_type: 'confirmed', payload: {}, created_at: '2030-01-01T09:00:00Z' }],
}

export const doctorBooking: Booking = {
  id: 2,
  reference: 'BK-FFFFF55555',
  domain: 'doctor',
  status: 'pending_confirmation',
  details: {
    doctor_name: 'Dr. Asha Rao',
    specialization: 'cardiologist',
    clinic: 'TEST PROVIDER Heart Clinic',
    city: 'Bengaluru',
    appointment_date: '2030-02-03',
    slot_time: '10:30',
  },
  total_amount: '900.00',
  currency: 'INR',
  provider_name: 'TEST PROVIDER',
  provider_ref: null,
  needs_attention_reason: null,
  created_at: '2030-01-01T09:00:00Z',
  updated_at: '2030-01-01T09:00:00Z',
  items: [],
  events: [],
}

export const chatReply = (overrides: Partial<ChatResponse> = {}): ChatResponse => ({
  conversation_id: 7,
  reply: 'What is the full delivery address?',
  ai_mode: 'offline',
  fallback_notice: null,
  intent: 'book_flower',
  domain: 'flower',
  missing_slots: ['delivery_address'],
  options: [],
  confirmation_card: null,
  bookings: [],
  ...overrides,
})

/** Builds a fetch mock that routes by URL + method. */
export function mockFetch(routes: Record<string, (init: RequestInit) => { status?: number; body: unknown }>) {
  // `init` is declared non-optional so tests can assert on it without null checks;
  // every call the app makes supplies one.
  return vi.fn(async (input: RequestInfo | URL, init: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method ?? 'GET').toUpperCase()
    const key = Object.keys(routes).find((candidate) => {
      const [routeMethod, routePath] = candidate.split(' ')
      return routeMethod === method && url.endsWith(routePath)
    })
    if (!key) {
      return new Response(JSON.stringify({ error: `no route for ${method} ${url}`, code: 'not_mocked' }), {
        status: 404, headers: { 'Content-Type': 'application/json' },
      })
    }
    const { status = 200, body } = routes[key](init)
    return new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    })
  })
}
