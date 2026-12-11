// Thin fetch wrapper for the FastAPI backend. All paths are relative
// so this works unchanged whether served by `python webapp.py`
// (same origin) or proxied by the Vite dev server (`npm run dev`).
//
// VITE_BOOKING_AGENT_API_KEY, if set at build time, is sent as
// X-API-Key on every request. This is a browser-visible value (baked
// into the built JS bundle), so it is only meaningful as a shared
// deployment secret behind a trusted network/reverse proxy, not as a
// per-user credential — see docs/Security_Considerations.md. A real
// multi-user deployment needs per-user auth (SSO/OAuth) in front of
// this, which this project does not implement.
const API_KEY = import.meta.env.VITE_BOOKING_AGENT_API_KEY

async function request(path, options) {
  const headers = { 'Content-Type': 'application/json' }
  if (API_KEY) headers['X-API-Key'] = API_KEY
  const response = await fetch(path, {
    headers,
    ...options,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(body.detail || `Request failed with status ${response.status}`)
  }
  return body
}

export function listDomains() {
  return request('/api/domains')
}

export function createSession(domain) {
  return request('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ domain }),
  })
}

export function sendMessage(sessionId, message) {
  return request(`/api/sessions/${sessionId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  })
}

export function endSession(sessionId) {
  return request(`/api/sessions/${sessionId}`, { method: 'DELETE' })
}
