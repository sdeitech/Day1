// Helpers for writing what a model says, and a scripted model for tests.
//   say / call / calls / toolUse   the shapes a model turn takes (used by the built-in brain and by the tests)
//   createScriptedLlm              replays exact answers, to test how the gate copes with a model that misbehaves
// The built-in conversation engine is in localBrain.js.

export const say = (text) => ({ stopReason: 'end_turn', content: [{ type: 'text', text }] });
let seq = 0;
export const toolUse = (name, input, id) => ({ type: 'tool_use', id: id ?? `toolu_${++seq}`, name, input });
export const calls = (...blocks) => ({ stopReason: 'tool_use', content: blocks });
export const call = (name, input) => calls(toolUse(name, input));

export function createScriptedLlm({ classify, steps = [] } = {}) {
  const queue = [...steps];
  const counts = { classify: 0, step: 0 };
  const seen = [];
  return {
    counts,
    seen,
    async classify(args) { counts.classify++; return typeof classify === 'function' ? classify(args) : classify; },
    async step(args) {
      counts.step++;
      seen.push({ ...args, messages: JSON.parse(JSON.stringify(args.messages)) }); // what the model was shown at this step
      const next = queue.shift();
      if (!next) throw new Error('script exhausted');
      return typeof next === 'function' ? next(args) : next;
    },
  };
}
