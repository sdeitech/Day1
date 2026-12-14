export type AiMode = 'claude' | 'groq' | 'offline'
export type Domain = 'flower' | 'doctor'

export interface User {
  id: number
  display_name: string
}

export interface LoginResponse {
  token: string
  user: User
  ai_mode: AiMode
}

export interface ChatOption {
  label: string
  value: string
  kind: 'slot' | 'command'
}

export interface ConfirmationCard {
  booking_id: number
  reference: string
  domain: Domain
  title: string
  lines: string[]
  total_amount: string
  currency: string
  confirmation_hash: string
  expires_at: string
  provider_name: string
  requires_explicit_click: boolean
}

export interface BookingItem {
  id: number
  sku: string
  description: string
  quantity: number
  unit_price: string
  line_total: string
}

export interface BookingEvent {
  id: number
  event_type: string
  payload: Record<string, unknown>
  created_at: string
}

export interface Booking {
  id: number
  reference: string
  domain: Domain
  status: string
  details: Record<string, any>
  total_amount: string
  currency: string
  provider_name?: string | null
  provider_ref?: string | null
  needs_attention_reason?: string | null
  confirmation_hash?: string | null
  created_at: string
  updated_at: string
  items: BookingItem[]
  events?: BookingEvent[]
}

export interface ChatResponse {
  conversation_id: number
  reply: string
  ai_mode: AiMode
  fallback_notice?: string | null
  intent?: string | null
  domain?: string | null
  missing_slots: string[]
  options: ChatOption[]
  confirmation_card?: ConfirmationCard | null
  bookings: Booking[]
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  card?: ConfirmationCard | null
  options?: ChatOption[]
  mode?: AiMode
  pending?: boolean
}

export interface FaultSetting {
  scenario: string
  domain?: string | null
  one_shot: boolean
}

export interface Scenario {
  value: string
  label: string
}

export interface ApiErrorBody {
  error: string
  code: string
  detail?: string | null
  data?: Record<string, any> | null
}
