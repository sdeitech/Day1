export type AgentState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'user_speaking'
  | 'processing'
  | 'speaking'
  | 'ended'

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  interim?: boolean
  pending?: boolean
}

export interface BookingContext {
  intent?: string | null
  specialty?: string | null
  doctor?: string | null
  preferred_date?: string | null
  time_preference?: string | null
  patient_name?: string | null
  booking_status?: string | null
  appointment_code?: string | null
  status?: string | null
}

export interface ClinicInfo {
  name: string
  phone: string | null
  address: string | null
  timezone: string
  emergency_number: string
}

export interface SessionInfo {
  session_id: string
  token: string
  expires_in: number
  clinic: { name: string; phone: string | null; emergency_number: string }
  transcript_retention_days: number
}

export type ServerEvent =
  | { type: 'ready'; session_id: string; context: BookingContext; resumed: boolean; mode?: 'live' | 'cascade'; history: { role: 'user' | 'assistant'; text: string }[] }
  | { type: 'transcript_partial'; turn_id: string; text: string }
  | { type: 'assistant_partial'; turn_id: string; text: string }
  | { type: 'state'; state: 'listening' | 'processing' | 'speaking' }
  | { type: 'transcript'; turn_id: string; text: string; empty?: boolean }
  | { type: 'assistant_text'; turn_id: string; text: string; final: boolean; interrupted?: boolean }
  | { type: 'audio'; turn_id: string; seq: number; format: string; data: string; text?: string; sample_rate?: number }
  | { type: 'audio_done'; turn_id: string }
  | { type: 'tts_unavailable'; turn_id: string; text: string; final: boolean }
  | { type: 'audio_interrupted'; turn_id: string }
  | { type: 'context'; context: BookingContext }
  | { type: 'handover'; turn_id: string }
  | { type: 'emergency'; turn_id: string }
  | { type: 'error'; code: string; message: string; recoverable: boolean }
  | { type: 'warning'; message: string }
  | { type: 'session_ended' }
  | { type: 'pong' }
