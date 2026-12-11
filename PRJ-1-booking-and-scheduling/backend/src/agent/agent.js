import { createLaneRunner } from './loop.js';
import { checkPlan } from './gate.js';
import { isEmergency, EMERGENCY_REPLY } from './emergency.js';
import { IntentInput } from './schemas.js';
import { answer as knowledge, CLARIFY_REPLIES } from './knowledge.js';
import { yesNo, productFrom, asksForChange } from './nlu.js';
import { createTask } from './session.js';
import { createHandoff } from '../tools/shared.js';
import { todayISO, weekdayName } from '../tools/dates.js';

// Starting over: "start over", "never mind", "forget it", or the same followed by a new request ("never mind, I want flowers").
const RESET = /^(?:actually[, ]+)?(?:start over|let'?s start over|never ?mind|forget (?:it|that)|scrap that|cancel that|stop that)\b[\s,.:;!-]*/i;
const ABORT = /^(?:cancel|stop|quit|exit|abort|never ?mind)[.!\s]*$/i;
export const parseYesNo = (text) => yesNo(text).answer;

const CONFIRM_HINT = 'Reply “yes” to go ahead, or “no” to leave it.';
const NUDGES = [
  'I need a yes or no before I go ahead.',
  'I will wait for your yes or no. You can also tell me what you would like to change.',
];

export function createAgent({ llm, stores, audit, config, now = () => new Date() }) {
  const runner = createLaneRunner({ llm, stores, audit, config, now });
  const ctxFor = (session, task = null) => ({ session, task, stores, audit, now });
  const out = (status, parts, extra = {}) => ({ status, reply: parts.filter(Boolean).join('\n\n'), ...extra });

  function seed(session, task) {
    const date = todayISO(now(), config.timeZone);
    // The person's words go in as quoted data. Today's date is supplied so the model never guesses it.
    task.messages = [{
      role: 'user',
      content: `Context: today is ${date} (${weekdayName(date)}), time zone ${config.timeZone}.\nLane: ${task.lane}. Action: ${task.action}.\nWhat the person said: ${JSON.stringify(session.originalText)}\nDetails already found: ${JSON.stringify(task.details)}`,
    }];
  }

  // Turn one lane result into the reply, moving on to the next task when one finishes.
  async function finish(session, result, said = []) {
    const current = session.tasks[session.current];
    if (result.type === 'done') {
      session.offer = null;
      const next = session.tasks[session.current + 1];
      if (next) {
        session.current++;
        seed(session, next);
        return finish(session, await runner.run(session, next), [...said, result.text]);
      }
      return out('done', [...said, result.text]);
    }
    if (result.type === 'confirm') {
      if (current) current.lastPrompt = result.text;
      return out('confirm', [...said, result.text, CONFIRM_HINT], { pendingConfirmation: { summary: result.text } });
    }
    if (result.type === 'handoff') {
      for (const t of session.tasks.slice(session.current + 1)) t.status = 'handoff'; // later tasks wait for staff too
      return out('handoff', [...said, result.text], { ticketId: result.ticketId });
    }
    if (current) current.lastPrompt = result.text;
    return out('reply', [...said, result.text]);
  }

  async function classify(session, text, page) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await llm.classify({ message: text, history: session.recentUser.slice(0, -1), page, offer: session.offer });
        const parsed = IntentInput.safeParse(raw);
        if (parsed.success) return { ...parsed.data, confidence: Math.min(1, Math.max(0, parsed.data.confidence)) };
      } catch (e) {
        if (attempt === 1) throw e;
      }
    }
    return null; // twice invalid: treated as unclear
  }

  const activeTask = (session) => {
    const t = session.tasks[session.current];
    return t && (t.status === 'awaiting_confirm' || t.status === 'awaiting_user') ? t : null;
  };
  const clear = (session) => { session.tasks = []; session.current = 0; session.offer = null; };
  const count = (session, key) => { session.said[key] = (session.said[key] ?? 0) + 1; return session.said[key] - 1; };

  // The words of a reply that involves no booking or order. With a model, it phrases the reply in its own words from the facts
  // code gives it. Without one, or if the model fails, the reference text is used as it is. A model never supplies the facts.
  async function phrase(session, kind, message, reference) {
    if (!llm.chat) return reference;
    try {
      const text = await llm.chat({ kind, message, history: session.recentUser.slice(0, -1), previous: session.lastReply ?? null, reference });
      return typeof text === 'string' && text.trim() ? text.trim() : reference;
    } catch (e) {
      console.error('chat model failed:', e?.name); // class only
      return reference;
    }
  }

  // A question about the clinic or the shop, a greeting, or something outside the job.
  async function talk(session, { intent, topic }, text = '') {
    const key = topic ?? 'off_topic';
    const res = knowledge({ topic: key, productId: key === 'flower_catalog' ? productFrom(text) : null }, { stores, session, n: count(session, key) });
    session.clarifications = 0;
    if (res.handoff) {
      const ticket = createHandoff(ctxFor(session, activeTask(session)), 'the person asked for a human');
      clear(session);
      return out('handoff', [res.text], { ticketId: ticket.ticketId });
    }
    session.offer = res.offer ?? session.offer;
    const kind = key === 'off_topic' || key === 'medical_advice' ? key : 'answer';
    const words = await phrase(session, kind, text, res.text);
    return out(intent === 'other' ? 'declined' : 'reply', [words], { topic: key });
  }

  async function startFrom(session, text, intent) {
    const plan = checkPlan(intent.tasks, { session, config });
    audit.write({ sessionId: session.id, event: 'plan_check', ok: plan.ok, reason: plan.code });
    if (!plan.ok) return out(plan.code === 'SIGN_IN' ? 'signin' : 'declined', [plan.reason]);

    session.clarifications = 0;
    session.offer = null;
    session.originalText = text;
    session.tasks = intent.tasks.map(createTask);
    session.current = 0;
    seed(session, session.tasks[0]);
    return finish(session, await runner.run(session, session.tasks[0]));
  }

  // A new request: work out what the person wants.
  async function newRequest(session, text, page) {
    let intent;
    try {
      intent = await classify(session, text, page);
    } catch (e) {
      console.error('model call failed:', e?.name); // class only: a message could echo the conversation
      const ticket = createHandoff(ctxFor(session), 'the assistant service failed');
      return out('handoff', ['I am having trouble right now, so I have passed this to our staff.'], { ticketId: ticket.ticketId });
    }
    audit.write({ sessionId: session.id, event: 'route', intent: intent?.intent ?? 'invalid', topic: intent?.topic ?? null, confidence: intent?.confidence ?? null, tasks: intent?.tasks.length ?? 0 });

    if (intent?.intent === 'urgent') {
      const ticket = createHandoff(ctxFor(session), 'urgent wording flagged by the intent step');
      return out('handoff', [EMERGENCY_REPLY], { ticketId: ticket.ticketId });
    }
    if (intent?.intent === 'other') return talk(session, intent, text);
    const sure = intent && intent.confidence >= config.confidenceThreshold;
    if (sure && (intent.intent === 'info' || intent.intent === 'chitchat') && intent.topic) return talk(session, intent, text);
    if (!intent || !sure || intent.tasks.length === 0 || intent.intent === 'unclear' || intent.intent === 'info' || intent.intent === 'chitchat') {
      session.clarifications++;
      if (session.clarifications > config.maxClarificationsPerSession) {
        const ticket = createHandoff(ctxFor(session), 'could not tell what the person wants');
        return out('handoff', ['I am not sure what you need, so I have passed this to our staff.'], { ticketId: ticket.ticketId });
      }
      const reference = CLARIFY_REPLIES[Math.min(session.clarifications - 1, CLARIFY_REPLIES.length - 1)];
      return out('reply', [await phrase(session, 'clarify', text, reference)]);
    }
    return startFrom(session, text, intent);
  }

  // The person is in the middle of something and says something that is not the answer: a question, small talk, or a different request.
  // Returns a reply, or null when the message belongs to the task in hand.
  async function sideTrack(session, task, text, page) {
    let intent;
    try { intent = await classify(session, text, page); } catch { return null; } // a failed side check never blocks the task
    if (!intent || intent.confidence < config.confidenceThreshold) return null;
    audit.write({ sessionId: session.id, event: 'route', intent: intent.intent, topic: intent.topic, confidence: intent.confidence, tasks: intent.tasks.length, during: task.lane });

    if (intent.intent === 'urgent') {
      const ticket = createHandoff(ctxFor(session, task), 'urgent wording flagged by the intent step');
      clear(session);
      return out('handoff', [EMERGENCY_REPLY], { ticketId: ticket.ticketId });
    }
    const back = task.lastPrompt ? `Now, back to where we were:\n${task.lastPrompt}` : null;
    if ((intent.intent === 'info' || intent.intent === 'chitchat') && intent.topic) {
      const r = await talk(session, intent, text);
      return r.status === 'handoff' ? r : { ...r, reply: [r.reply, back].filter(Boolean).join('\n\n'), ...(task.status === 'awaiting_confirm' && { pendingConfirmation: { summary: task.pending.pause.summary } }) };
    }
    if (intent.intent === 'other' && intent.confidence >= 0.9) {
      const r = await talk(session, intent, text);
      return { ...r, reply: [r.reply, back].filter(Boolean).join('\n\n') };
    }
    const first = intent.tasks[0];
    if ((intent.intent === 'appointment' || intent.intent === 'flowers') && first && (first.lane !== task.lane || (first.action === 'cancel' && task.action !== 'cancel'))) {
      clear(session); // the person has moved on; an unanswered confirmation is dropped and never runs
      return startFrom(session, text, intent);
    }
    return null;
  }

  async function handle(session, text, page) {
    audit.write({ sessionId: session.id, event: 'message', input: { length: text.length, page } }); // length only, never the words
    session.recentUser = [...session.recentUser, text].slice(-4);

    if (isEmergency(text)) {
      const ticket = createHandoff(ctxFor(session, activeTask(session)), 'possible emergency wording');
      clear(session);
      return out('handoff', [EMERGENCY_REPLY], { ticketId: ticket.ticketId });
    }

    const reset = RESET.exec(text.trim());
    if (reset) {
      clear(session);
      const rest = text.trim().slice(reset[0].length);
      if (rest.split(/\s+/).filter(Boolean).length < 2) return out('reply', ['Okay, I have cleared that and nothing has been changed. What would you like to do?']);
      text = rest; // carry on with what they said after it
    }

    const task = activeTask(session);
    if (task?.status === 'awaiting_confirm') {
      const yn = yesNo(text);
      if (yn.answer !== null) return finish(session, await runner.resume(session, task, { approve: yn.answer, note: yn.answer === false ? yn.note : '' }));
      const side = await sideTrack(session, task, text, page);
      if (side) return side;
      // "What about Friday?" or "make it 11" is a no with a change attached, not an unclear answer.
      if (asksForChange(text)) return finish(session, await runner.resume(session, task, { approve: false, note: text }));
      const n = task.nudges ?? 0;
      task.nudges = n + 1;
      return out('confirm', [NUDGES[Math.min(n, NUDGES.length - 1)], task.pending.pause.summary, CONFIRM_HINT], { pendingConfirmation: { summary: task.pending.pause.summary } });
    }
    if (task?.status === 'awaiting_user') {
      if (ABORT.test(text.trim())) { clear(session); return out('reply', ['Okay, I have stopped that and nothing has been changed. What would you like to do?']); }
      const side = await sideTrack(session, task, text, page);
      if (side) return side;
      if (task.pending) return finish(session, await runner.resume(session, task, { answer: text }));
      task.messages.push({ role: 'user', content: text });
      return finish(session, await runner.run(session, task));
    }
    return newRequest(session, text, page);
  }

  async function handleMessage(session, text, page = 'other') {
    const result = await handle(session, text, page);
    session.lastReply = result.reply; // so the next answer can be worded differently
    return result;
  }

  // The REST button path: the person's yes or no, without typing it.
  async function resolveConfirmation(session, approve) {
    const task = activeTask(session);
    if (task?.status !== 'awaiting_confirm') return null;
    return finish(session, await runner.resume(session, task, { approve }));
  }

  return { handleMessage, resolveConfirmation };
}
