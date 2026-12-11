export type FindingSeverity = 'critical' | 'medium' | 'minor';

export type AgentPhase =
  | 'understanding'
  | 'opening'
  | 'inspecting'
  | 'collecting'
  | 'analyzing'
  | 'generating';

export interface Finding {
  id: string;
  title: string;
  description: string;
  severity: FindingSeverity;
  suggestedSolution: string;
  category: string;
}

export interface UXReport {
  website: {
    requestedUrl: string;
    finalUrl: string;
    title: string;
    screenshotUrl: string;
  };
  overallScore: number;
  summary: string;
  totalIssues: number;
  issueBreakdown: {
    critical: number;
    medium: number;
    minor: number;
  };
  findings: Finding[];
  accessibility: {
    observations: string[];
  };
  responsive: {
    observations: string[];
  };
  generatedAt: string;
}

export interface AgentActivityEvent {
  type: 'activity';
  phase: AgentPhase;
  status: 'running' | 'completed' | 'error';
  message: string;
  detail?: string;
}

export type AgentStreamEvent =
  | AgentActivityEvent
  | { type: 'report'; report: UXReport }
  | { type: 'error'; message: string; code?: string }
  | { type: 'done' };
