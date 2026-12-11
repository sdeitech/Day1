// Helpers for tests that replace the model with exact answers.
const none = { reason: null, dateText: null, occasion: null, recipient: null, postcode: null, address: null };
export const taskOf = (lane, action, details = {}) => ({ lane, action, details: { ...none, ...details } });
export const intentOf = (...tasks) => ({ intent: tasks[0].lane === 'clinic' ? 'appointment' : 'flowers', confidence: 0.95, topic: null, tasks });
export const CLINIC_BOOK = intentOf(taskOf('clinic', 'book', { reason: 'checkup' }));
export const FLOWERS_ORDER = intentOf(taskOf('flowers', 'order'));

// The JSON inside the most recent tool_result the model was shown.
export function lastResult({ messages }) {
  const last = messages.at(-1);
  const block = Array.isArray(last.content) ? last.content[0] : null;
  return block ? { ...JSON.parse(block.content), isError: Boolean(block.is_error) } : null;
}
export const lastResultText = ({ messages }) => JSON.stringify(messages.at(-1).content);
