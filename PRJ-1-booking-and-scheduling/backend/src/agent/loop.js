import { registry } from '../tools/registry.js';
import { ToolError } from '../tools/errors.js';
import { createHandoff } from '../tools/shared.js';
import { checkCall } from './gate.js';
import { LANE_SYSTEM } from './prompts.js';

const errResult = (use, obj) => ({ type: 'tool_result', tool_use_id: use.id, content: typeof obj === 'string' ? obj : JSON.stringify(obj), is_error: true });
const okResult = (use, obj) => ({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(obj) });

// Diagram 2: the execution loop. The model picks the next call. Code decides whether it runs.
export function createLaneRunner({ llm, stores, audit, config, now }) {
  const ctxFor = (session, task) => ({ session, task, identity: session.identity, stores, config, now, audit });
  const log = (session, task, row) => audit.write({ sessionId: session.id, taskId: task.id, lane: task.lane, ...row });

  function handoff(session, task, reason, text) {
    const ticket = createHandoff(ctxFor(session, task), reason);
    task.status = 'handoff';
    return { type: 'handoff', ticketId: ticket.ticketId, text: text ?? 'I am passing this to a member of our staff, who will pick it up from here.' };
  }

  async function execute(session, task, tool, input, use) {
    let timer;
    try {
      const out = await Promise.race([
        tool.handler(input, ctxFor(session, task)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new ToolError('TIMEOUT', 'The tool took too long.')), config.toolTimeoutMs); }),
      ]);
      // Diagram 2, step 4: code checks the facts of the result, not just that it came back.
      if (tool.verify && !tool.verify(out)) {
        task.usage.replans++;
        log(session, task, { event: 'result', tool: tool.name, ok: false, reason: 'VERIFY_FAILED' });
        return errResult(use, { code: 'VERIFY_FAILED', message: 'The result could not be verified. Do not tell the person it worked.' });
      }
      if (tool.completes) task.completed = true;
      log(session, task, { event: 'result', tool: tool.name, ok: true });
      return okResult(use, out);
    } catch (e) {
      const known = e instanceof ToolError;
      task.usage.replans++;
      log(session, task, { event: 'result', tool: tool.name, ok: false, reason: known ? e.code : 'TOOL_FAILED' });
      if (!known) console.error('tool failed:', tool.name, e?.name); // name only, never the message: it could hold personal data
      return errResult(use, { code: known ? e.code : 'TOOL_FAILED', message: known ? e.publicMessage : 'The tool failed. Try once more at most, then hand off.' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function processCall(session, task, use) {
    const tool = registry.get(use.name);
    const verdict = checkCall(ctxFor(session, task), tool, use.input);
    if (verdict.decision !== 'ask') task.usage.calls++; // a refused call still uses budget; asking for a yes does not
    log(session, task, { event: 'call', tool: use.name, decision: verdict.decision, reason: verdict.reason, input: verdict.input ?? use.input });

    if (verdict.decision === 'deny') {
      task.usage.replans++;
      if (verdict.handoff) return { stop: handoff(session, task, verdict.reason, 'This one needs a staff member to approve it, so I have passed it to them.') };
      return { result: errResult(use, { code: 'NOT_ALLOWED', message: verdict.reason }) };
    }
    if (verdict.decision === 'ask')
      return { pause: { kind: 'confirm', key: verdict.key, summary: tool.summarize(verdict.input, ctxFor(session, task)) } };
    if (tool.pausesTurn) {
      task.usage.questions++;
      return { pause: { kind: 'ask', question: verdict.input.question } };
    }
    return { result: await execute(session, task, tool, verdict.input, use) };
  }

  // The time budget covers working time only. Every run and every resume starts it afresh,
  // so a person taking a few minutes to say yes is never counted against the task.
  // The call and replan limits guard one turn against a runaway loop, so a long chat with a few corrections is not cut off.
  // The question limit stays for the whole task.
  async function run(session, task) {
    task.usage.startedAt = now().getTime();
    task.usage.calls = 0;
    task.usage.replans = 0;
    task.status = 'active';
    for (;;) {
      if (task.usage.replans > config.maxReplans) return handoff(session, task, 'too many refused or failed steps');
      if (now().getTime() - task.usage.startedAt > config.taskTimeBudgetMs) return handoff(session, task, 'time limit reached');

      let res;
      try {
        res = await llm.step({ system: LANE_SYSTEM[task.lane], tools: registry.modelSchemas(task.lane), messages: task.messages });
      } catch (e) {
        log(session, task, { event: 'llm_error', reason: e?.name ?? 'Error' });
        console.error('model call failed:', e?.name); // class only: a message could echo the conversation
        return handoff(session, task, 'the assistant service failed', 'I am having trouble right now, so I have passed this to our staff.');
      }
      if (res.stopReason === 'refusal' || res.stopReason === 'max_tokens') return handoff(session, task, `model stopped: ${res.stopReason}`);

      task.messages.push({ role: 'assistant', content: res.content });
      const uses = res.content.filter((b) => b.type === 'tool_use');

      if (uses.length === 0) {
        const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        if (task.completed || res.final) { task.status = 'done'; return { type: 'done', text }; } // `final` is set only by the built-in brain, for an answer that ends the request
        task.status = 'awaiting_user';
        return { type: 'reply', text: text || 'Is there anything else I can help with?' };
      }

      const results = new Array(uses.length).fill(null);
      for (let i = 0; i < uses.length; i++) {
        const out = await processCall(session, task, uses[i]);
        if (out.stop) return out.stop;
        if (out.pause) {
          // Later calls in the same turn wait. Every tool call needs a matching result, so they get one saying so.
          for (let j = i + 1; j < uses.length; j++) results[j] = errResult(uses[j], 'Not run: waiting for the person. Call it again afterwards if it is still needed.');
          task.pending = { index: i, uses, results, pause: out.pause };
          task.status = out.pause.kind === 'confirm' ? 'awaiting_confirm' : 'awaiting_user';
          return out.pause.kind === 'confirm' ? { type: 'confirm', text: out.pause.summary } : { type: 'reply', text: out.pause.question };
        }
        results[i] = out.result;
      }
      task.messages.push({ role: 'user', content: results });
    }
  }

  // The person answered a question (answer) or said yes or no to a confirmation (approve).
  async function resume(session, task, { answer, approve, note }) {
    const { index, uses, results, pause } = task.pending;
    task.pending = null;
    task.usage.startedAt = now().getTime();
    task.usage.calls = 0;
    task.usage.replans = 0;
    if (pause.kind === 'ask') {
      results[index] = okResult(uses[index], { answer });
    } else if (approve) {
      task.confirmed.add(pause.key);
      log(session, task, { event: 'confirm', tool: uses[index].name, decision: 'yes' });
      const out = await processCall(session, task, uses[index]); // the gate runs again, now with the yes on record
      if (out.stop) return out.stop;
      results[index] = out.result ?? errResult(uses[index], { code: 'NOT_RUN', message: 'The action could not be run.' });
    } else {
      log(session, task, { event: 'confirm', tool: uses[index].name, decision: 'no' });
      results[index] = errResult(uses[index], { code: 'DECLINED', message: 'The person said no. Do not try this again. Ask what they would like instead.' });
    }
    if (note) results.push({ type: 'text', text: note }); // what they said after the no, such as "no, make it Friday"; text may follow the tool results
    task.messages.push({ role: 'user', content: results });
    return run(session, task);
  }

  return { run, resume, handoff };
}
