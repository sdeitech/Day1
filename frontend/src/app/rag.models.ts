export interface RagDomainInfo {
  key: string; name: string; title: string; description: string; orgs: string[];
  docs: number; subjects: number; examples: string[];
}

export interface RagUser {
  id: string; name: string; role: string; description: string;
  orgs: string[]; clearance: string; allowedTypes: string[];
}

export interface RagCitation { n: number; docId: string; title: string; type: string; org: string; date: string; snippet: string; }
export interface RagStep { step: string; detail: string; }
export interface RagRetrieved { docId: string; title: string; score: number; }

export interface RagTrace {
  subject: string | null; intent: string; keys: string[]; authorizedDocs: number; blockedByPolicy: number;
  retrieved: RagRetrieved[]; grounding: string; steps: RagStep[];
}

export type RagStatus = 'answered' | 'not_available' | 'clarify';

export interface RagAnswer { status: RagStatus; answer: string; citations: RagCitation[]; trace: RagTrace; mode: string; }

export interface RagDoc { id: string; title: string; type: string; org: string; date: string; sensitivity: string; subject: string; text: string; }

export interface RagScenario { domain: string; userId: string; question: string; expect: RagStatus; why: string; }
