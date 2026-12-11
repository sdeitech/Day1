import { API_URL, APP_NAME } from './config';

const USER_ID = 'user_1';

export async function createSession() {
  const sessionId = 's_' + Date.now();
  const res = await fetch(`${API_URL}/apps/${APP_NAME}/users/${USER_ID}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  if (!res.ok) throw new Error(`Session error ${res.status}`);
  return sessionId;
}

// Sends a message; returns { reply, toolsUsed }
export async function sendMessage(sessionId, text) {
  const res = await fetch(`${API_URL}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appName: APP_NAME,
      userId: USER_ID,
      sessionId,
      newMessage: { role: 'user', parts: [{ text }] },
    }),
  });
  if (!res.ok) throw new Error(`Agent error ${res.status}`);
  const events = await res.json();
  const toolsUsed = [];
  let reply = '';
  for (const ev of events) {
    for (const p of ev?.content?.parts ?? []) {
      if (p.functionCall) toolsUsed.push(p.functionCall.name);
      if (p.text && ev.content.role === 'model') reply = p.text; // last model text
    }
  }
  return { reply: reply || '(no reply)', toolsUsed };
}
