import { randomUUID } from 'node:crypto';

export function createSessionStore() {
  const sessions = new Map();
  return {
    create(identity) {
      const s = {
        id: randomUUID(),
        identity: identity ?? null,
        tasks: [],
        current: 0,
        clarifications: 0,
        recentUser: [], // last few things the person said, for the intent step
        offer: null, // what the assistant last suggested (appointment or flowers), so a bare "yes" has a meaning
        said: {}, // how many times each kind of answer has been given, so it can vary its wording
        originalText: '',
        busy: Promise.resolve(), // one message at a time per session
      };
      sessions.set(s.id, s);
      return s;
    },
    get: (id) => sessions.get(id) ?? null,
  };
}

export function createTask({ lane, action, details }) {
  return {
    id: randomUUID(),
    lane,
    action,
    details,
    messages: [],
    status: 'active', // active | awaiting_user | awaiting_confirm | done | handoff
    usage: { calls: 0, replans: 0, questions: 0, startedAt: null },
    confirmed: new Set(), // confirmation keys the person has said yes to
    pending: null,
    completed: false,
  };
}

// What is safe to show the owner of a session.
export const sessionView = (s) => ({
  sessionId: s.id,
  tasks: s.tasks.map((t) => ({ taskId: t.id, lane: t.lane, action: t.action, status: t.status, toolCalls: t.usage.calls })),
  current: s.current,
  pendingConfirmation: s.tasks[s.current]?.status === 'awaiting_confirm' ? { summary: s.tasks[s.current].pending.pause.summary } : null,
});
