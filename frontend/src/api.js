// Thin API client for the Django backend.
const BASE = import.meta.env.VITE_API_BASE || "/api";

export class ApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.");
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const detail = body?.reply || body?.error?.detail || body?.error?.message;
    throw new ApiError(
      typeof detail === "string" ? detail : `Request failed (${res.status})`,
      { status: res.status, body },
    );
  }
  return body;
}

export const sendChatMessage = (sessionId, message) =>
  request("/chat/", {
    method: "POST",
    body: JSON.stringify({ session_id: sessionId || null, message }),
  });

export const fetchSession = (sessionId) => request(`/chat/sessions/${sessionId}/`);
