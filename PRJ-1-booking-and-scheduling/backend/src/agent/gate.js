// The guardrail gate. Plain code. The model cannot reach inside it, and nothing here reads a prompt.
const LANE_ACTIONS = { clinic: ['book', 'cancel', 'reschedule'], flowers: ['order', 'cancel'] };

export function hasIdentity(requires, identity) {
  if (!requires) return true;
  if (!identity) return false;
  if (requires === 'patient') return Boolean(identity.patientId);
  if (requires === 'customer') return Boolean(identity.customerId);
  return Boolean(identity.patientId || identity.customerId); // 'either'
}

// Diagram 1, step 3: check the plan before anything runs.
export function checkPlan(tasks, { session, config }) {
  if (!tasks.length) return { ok: false, code: 'EMPTY', reason: 'I could not find a request in that message.' };
  if (tasks.length > config.maxTasksPerMessage)
    return { ok: false, code: 'TOO_MANY', reason: `I can handle up to ${config.maxTasksPerMessage} requests at a time. Please send them in smaller parts.` };
  for (const t of tasks)
    if (!LANE_ACTIONS[t.lane]?.includes(t.action)) return { ok: false, code: 'BAD_ACTION', reason: 'I could not tell exactly what you want done. Could you rephrase?' };
  if (tasks.some((t) => t.lane === 'clinic') && !hasIdentity('patient', session.identity))
    return { ok: false, code: 'SIGN_IN', reason: 'Please sign in first, using the menu at the top right and I will carry on from there. I need to know which patient this is for.' };
  if (tasks.some((t) => t.lane === 'flowers') && !hasIdentity('customer', session.identity))
    return { ok: false, code: 'SIGN_IN', reason: 'Please sign in first, using the menu at the top right and I will carry on from there. I need to know which account to order on.' };
  return { ok: true };
}

// Diagram 2, step 2: every tool call passes here. Returns allow, ask (needs the person's yes) or deny.
export function checkCall(ctx, tool, rawInput) {
  const { session, task, config, now } = ctx;
  const deny = (reason, extra = {}) => ({ decision: 'deny', reason, ...extra });

  if (!tool) return deny('Unknown tool.');
  // Least privilege: a tool outside this lane is refused even if the model names it exactly.
  if (tool.lane !== 'shared' && tool.lane !== task.lane) return deny(`${tool.name} is not available in the ${task.lane} lane.`);
  if (task.usage.calls >= config.maxToolCallsPerTask) return deny('The tool-call limit for this task has been reached.');
  if (task.usage.startedAt && now().getTime() - task.usage.startedAt > config.taskTimeBudgetMs) return deny('The time limit for this task has been reached.');

  // Inputs are checked against the tool's own schema. Strict schemas also refuse extra keys, such as a patient id.
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const why = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    return deny(`Invalid input. ${why}`);
  }
  const input = parsed.data;

  // Identity comes from the session. No tool takes a person's id as an input.
  if (!hasIdentity(tool.requires, session.identity)) return deny('The person must be signed in for this.');
  if (tool.pausesTurn && task.usage.questions >= config.maxQuestionsPerTask) return deny('The question limit for this task has been reached. Use handoff_to_human.');

  const extra = tool.extraCheck?.(input, ctx);
  if (extra) return deny(extra.reason, { handoff: Boolean(extra.handoff) });

  if (tool.needsConfirm) {
    const key = tool.confirmKey(input);
    if (!task.confirmed.has(key)) return { decision: 'ask', key, input };
  }
  return { decision: 'allow', input };
}
