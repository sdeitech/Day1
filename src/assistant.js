// Public entry point used by the server and CLI.
import path from 'node:path';
import { config } from './config.js';
import { createAgents } from './agents.js';
import { GeminiClient } from './gemini.js';
import { runTurn } from './runtime.js';
import { CARD_NOTICE, detectEmergency, emergencyReply, redactCardNumbers } from './safety.js';
import { SessionStore, trimHistory } from './sessions.js';
import { Store } from './store.js';

export class BookingAssistant {
  /**
   * @param {object} [o]
   * @param {object} [o.client]   anything with generate(); defaults to GeminiClient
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

  /** Serialise work per session so concurrent requests can't interleave or resurrect history. */
  #withLock(id, fn) {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.then(() => {}, () => {}).finally(() => { if (this.locks.get(id) === tail) this.locks.delete(id); });
    this.locks.set(id, tail);
    return run;
  }

  /** @returns {Promise<{reply: string, agent: string, tools: string[], blocked: boolean, redacted: boolean}>} */
  chat(sessionId, message, { onEvent } = {}) {
    return this.#withLock(sessionId, () => this.#chat(sessionId, message, onEvent));
  }

  reset(sessionId) {
    return this.#withLock(sessionId, () => this.sessions.reset(sessionId));
  }

  async #chat(sessionId, message, onEvent = () => {}) {
    const raw = String(message ?? '').trim().slice(0, 2000);
    if (!raw) return { reply: 'Please type a message.', agent: 'Front Desk', tools: [], blocked: false, redacted: false };
    const session = this.sessions.get(sessionId);

    // Guardrail 1: card numbers are removed before anything is stored or sent to the AI.
    const { text, found } = redactCardNumbers(raw);
    if (found) onEvent({ type: 'redacted', count: found });

    // Guardrail 2: emergencies get a fixed reply, no model call.
    if (detectEmergency(text)) {
      const reply = emergencyReply();
      session.history.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: reply }] });
      session.agent = null;
      this.sessions.save(session);
      onEvent({ type: 'blocked' });
      return { reply, agent: 'Safety Guardrail', tools: [], blocked: true, redacted: found > 0 };
    }

    const snapshot = { history: session.history.slice(), customer: { ...session.context.customer } };
    session.history.push({ role: 'user', parts: [{ text }] });
    trimHistory(session.history, config.maxHistory);
    const startAgent = this.agents.byName[session.agent] ?? this.agents.frontDesk;

    let result;
    try {
      result = await runTurn({ client: this.client, agent: startAgent, history: session.history, context: session.context, onEvent });
    } catch (err) {
      // Nothing was written in this turn (runTurn handles that case): roll back so history stays valid.
      session.history = snapshot.history;
      session.context.customer = snapshot.customer;
      throw err;
    }
    session.agent = result.agent.name;
    this.sessions.save(session);
    const reply = found ? `${CARD_NOTICE}\n\n${result.text}` : result.text;
    return { reply, agent: result.agent.name, tools: result.toolsUsed, blocked: false, redacted: found > 0 };
  }

  get model() {
    return this.client.model ?? this.client.fixedModel ?? 'auto';
  }
}
