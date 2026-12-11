import type { ClinicInfo, SessionInfo } from '../types'

export class ApiError extends Error {
  code: string
  status: number
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the clinic server. Check your connection.')
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    const err = body?.error ?? { code: 'http_error', message: body?.detail ?? res.statusText }
    throw new ApiError(res.status, err.code, err.message)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const api = {
  clinic: () => request<ClinicInfo>('/api/clinic'),
  createSession: (recording_consent: boolean, transcript_consent: boolean) =>
    request<SessionInfo>('/api/voice/session', {
      method: 'POST',
      body: JSON.stringify({ recording_consent, transcript_consent }),
    }),
  endSession: (token: string) =>
    request<void>('/api/voice/session/end', { method: 'POST', headers: { 'X-Session-Token': token } }),
}

export function wsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}${path}`
}
