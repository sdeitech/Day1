import type { DomainModule, Question } from './types.js';

/** Support/general handling has no slots; the dedicated graph nodes answer or escalate. */
export const supportModule: DomainModule = {
  domain: 'SUPPORT',
  intents: ['HUMAN_SUPPORT'],
  actionKinds: [],
  searchFields: [],
  requiredFields: () => [],
  fieldQuestion: (): Question => ({ text: 'How can I help?' }),
  normalize: async (task) => ({ slots: task.slots, issues: [] }),
};

export const generalModule: DomainModule = {
  domain: 'GENERAL',
  intents: ['GENERAL_QUERY', 'UNKNOWN'],
  actionKinds: [],
  searchFields: [],
  requiredFields: () => [],
  fieldQuestion: (): Question => ({ text: 'How can I help?' }),
  normalize: async (task) => ({ slots: task.slots, issues: [] }),
};
