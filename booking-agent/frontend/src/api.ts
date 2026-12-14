/**
 * Thin typed wrapper around the backend REST API.
 *
 * The bearer token lives in localStorage (development-only auth) and is sent on
 * every call. No API key or secret is ever handled in the browser.
 */
import type {
  Booking,
  ChatResponse,
  ConfirmationCard,
  FaultSetting,
  LoginResponse,
  Scenario,
} from './types'

const BASE = (import.meta as any).env?.VITE_API_BASE ?? ''
const TOKEN_KEY = 'booking-agent.token'
const USER_KEY = 'booking-agent.user'

export class ApiError extends Error {
  status: number
  code: string
  data?: Record<string, any> | null

  constructor(status: number, code: string, message: string, data?: Record<string, any> | null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.data = data
  }
}

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setSession(token: string, user: unknown): void {
  window.localStorage.setItem(TOKEN_KEY, token)
  window.localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function getStoredUser<T>(): T | null {
  try {
    const raw = window.localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

export function clearSession(): void {
  window.localStorage.removeItem(TOKEN_KEY)
  window.localStorage.removeItem(USER_KEY)
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${BASE}${path}`, { ...init, headers })
  const text = await response.text()
  const body = text ? JSON.parse(text) : null

  if (!response.ok) {
    const code = body?.code ?? 'http_error'
    const message = body?.error ?? body?.detail ?? `Request failed (${response.status})`
    throw new ApiError(
      response.status,
      code,
      typeof message === 'string' ? message : JSON.stringify(message),
      body?.data,
    )
  }
  return body as T
}

export const api = {
  login: (displayName: string) =>
    request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ display_name: displayName }),
    }),

  sendMessage: (message: string, conversationId: number | null) =>
    request<ChatResponse>('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ message, conversation_id: conversationId }),
    }),

  listBookings: () => request<Booking[]>('/api/bookings'),

  trackBooking: (id: number) => request<Booking>(`/api/bookings/${id}`),

  getCard: (id: number) => request<ConfirmationCard>(`/api/bookings/${id}/card`),

  /** Confirm a booking. The idempotency key makes repeat clicks safe. */
  confirmBooking: (id: number, confirmationHash: string, idempotencyKey: string) =>
    request<Booking>(`/api/bookings/${id}/confirm`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ confirmation_hash: confirmationHash }),
    }),

  cancelBooking: (id: number, reason?: string) =>
    request<Booking>(`/api/bookings/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason ?? null }),
    }),

  changeAddress: (id: number, deliveryAddress: string) =>
    request<Booking>(`/api/bookings/${id}/address`, {
      method: 'PATCH',
      body: JSON.stringify({ delivery_address: deliveryAddress }),
    }),

  reschedule: (id: number, appointmentDate: string, slotTime: string) =>
    request<Booking>(`/api/bookings/${id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({ appointment_date: appointmentDate, slot_time: slotTime }),
    }),

  reconcile: () =>
    request<{ checked: number; resolved: number; still_pending: number }>(
      '/api/bookings/reconcile',
      { method: 'POST' },
    ),

  scenarios: () => request<{ scenarios: Scenario[] }>('/api/test-tools/scenarios'),

  getFault: () => request<FaultSetting>('/api/test-tools/fault'),

  setFault: (scenario: string, domain: string | null, oneShot: boolean) =>
    request<FaultSetting>('/api/test-tools/fault', {
      method: 'PUT',
      body: JSON.stringify({ scenario, domain, one_shot: oneShot }),
    }),

  providerRecord: (bookingId: number) =>
    request<Record<string, any>>(`/api/test-tools/provider-records/${bookingId}`),
}

/** RFC-4122 key per approval attempt; falls back when crypto.randomUUID is absent. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}
