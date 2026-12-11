// Public entry point used by the server and CLI.
import path from 'node:path';
import { config } from './config.js';
import { createAgents } from './agents.js';
import { GeminiClient } from './gemini.js';
import { runTurn } from './runtime.js';
import { detectEmergency, emergencyReply } from './safety.js';
import { SessionStore, trimHistory } from './sessions.js';
import { Store } from './store.js';

export class BookingAssistant {
  /**
   * @param {object} [o]
   * @param {object} [o.client]   anything with generate() — defaults to GeminiClient
   * @param {Store} [o.store]
   * @param {SessionStore} [o.sessions]
   * @param {() => Date} [o.now]
   * @param {(msg: string) => void} [o.log]
   */
  constructor({ client, store, sessions, now, log = () => {} } = {}) {
    this.client = client ?? new GeminiClient({ log });
    this.store = store ?? new Store(path.join(config.dataDir, 'db.json'));
    this.sessions = sessions ?? new SessionStore(path.join(config.dataDir, 'sessions'), { maxCached: config.maxSessionsInMemory });
    this.agents = createAgents({ store: this.store, now });
    this.locks = new Map();
  }

  /** Serialise turns per session so concurrent requests can't interleave history. */
  #withLock(id, fn) {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn);
    // The stored tail never rejects (no unhandled rejections); the caller still gets `run`'s error.
    const tail = run.then(() => {}, () => {}).finally(() => { if (this.locks.get(id) === tail) this.locks.delete(id); });
    this.locks.set(id, tail);
    return run;
  }

  /**
   * @returns {Promise<{reply: string, agent: string, tools: string[], blocked: boolean}>}
   */
  chat(sessionId, message, { onEvent } = {}) {
    return this.#withLock(sessionId, () => this.#chat(sessionId, message, onEvent));
  }

  async #chat(sessionId, message, onEvent = () => {}) {
    const text = String(message ?? '').trim().slice(0, 2000);
    if (!text) return { reply: 'Please type a message.', agent: 'Concierge', tools: [], blocked: false };
    const session = this.sessions.get(sessionId);

    const emergency = detectEmergency(text);
    if (emergency) {
      const reply = emergencyReply(emergency.category);
      session.history.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: reply }] });
      session.agent = null; // next turn starts at the Concierge again
      this.sessions.save(session);
      onEvent({ type: 'blocked', category: emergency.category });
      return { reply, agent: 'Safety Guardrail', tools: [], blocked: true };
    }

    const snapshot = { history: session.history.slice(), customer: { ...session.context.customer } };
    session.history.push({ role: 'user', parts: [{ text }] });
    trimHistory(session.history, config.maxHistory);
    const startAgent = this.agents.byName[session.agent] ?? this.agents.concierge;

    let result;
    try {
      result = await runTurn({ client: this.client, agent: startAgent, history: session.history, context: session.context, onEvent });
    } catch (err) {
      // Roll back this turn so history never holds a dangling function call.
      // (Bookings already written by tools stay; the next turn can list them.)
      session.history = snapshot.history;
      session.context.customer = { ...snapshot.customer, ...session.context.customer };
      throw err;
    }
    session.agent = result.agent.name;
    this.sessions.save(session);
    return { reply: result.text, agent: result.agent.name, tools: result.toolsUsed, blocked: false };
  }

  reset(sessionId) {
    this.sessions.reset(sessionId);
  }

  get model() {
    return this.client.model ?? this.client.fixedModel ?? 'auto';
  }
}
