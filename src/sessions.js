// Conversation sessions: Gemini history + active agent + known customer details.
import fs from 'node:fs';
import path from 'node:path';

export const isValidSessionId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);

export class SessionStore {
  /** @param {string|null} dir  folder for <id>.json files, or null for memory only (tests). */
  constructor(dir = null, { maxCached = 500 } = {}) {
    this.dir = dir;
    this.maxCached = maxCached;
    this.cache = new Map(); // LRU: Map keeps insertion order, oldest first
  }

  #file(id) {
    return path.join(this.dir, `${id}.json`);
  }

  #remember(id, session) {
    this.cache.delete(id);
    this.cache.set(id, session);
    // Evict least-recently-used sessions (they reload from disk on next use).
    while (this.dir && this.cache.size > this.maxCached) this.cache.delete(this.cache.keys().next().value);
  }

  get(id) {
    if (!isValidSessionId(id)) throw new Error('Invalid session id (use letters, digits, - or _; max 64).');
    if (this.cache.has(id)) {
      const cached = this.cache.get(id);
      this.#remember(id, cached);
      return cached;
    }
    let session = { id, agent: null, history: [], context: { customer: {} } };
    if (this.dir && fs.existsSync(this.#file(id))) {
      try { session = { ...session, ...JSON.parse(fs.readFileSync(this.#file(id), 'utf8')) }; } catch { /* start fresh */ }
    }
    this.#remember(id, session);
    return session;
  }

  save(session) {
    if (!this.dir) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const file = this.#file(session.id);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(session));
    fs.renameSync(`${file}.tmp`, file);
  }

  reset(id) {
    if (!isValidSessionId(id)) throw new Error('Invalid session id');
    this.cache.delete(id);
    if (this.dir && fs.existsSync(this.#file(id))) fs.unlinkSync(this.#file(id));
  }
}

/** Keep history under `max` entries, cutting only at a plain user text message. */
export function trimHistory(history, max) {
  if (history.length <= max) return history;
  for (let i = history.length - max; i < history.length; i++) {
    const c = history[i];
    if (c.role === 'user' && c.parts?.some((p) => typeof p.text === 'string')) {
      history.splice(0, i);
      return history;
    }
  }
  return history;
}
