export type AgentPhase =
  | 'understanding'
  | 'opening'
  | 'inspecting'
  | 'collecting'
  | 'analyzing'
  | 'generating';

export type ActivityStatus = 'running' | 'completed' | 'error';

export interface AgentActivityEvent {
  type: 'activity';
  phase: AgentPhase;
  status: ActivityStatus;
  message: string;
  detail?: string;
}

export interface AgentStreamError {
  type: 'error';
  message: string;
  code?: string;
}

export interface AgentStreamDone {
  type: 'done';
}

export interface AgentStreamReport {
  type: 'report';
  report: UXReport;
}

export type AgentStreamEvent =
  | AgentActivityEvent
  | AgentStreamError
  | AgentStreamDone
  | AgentStreamReport;

export interface HeadingData {
  level: number;
  text: string;
  id: string;
}

export interface LinkData {
  text: string;
  href: string;
  isInternal: boolean;
}

export interface ButtonData {
  text: string;
  ariaLabel: string;
  title: string;
  type: string;
}

export interface ImageData {
  src: string;
  alt: string;
  hasAltAttribute: boolean;
  width: number;
  height: number;
}

export interface FormInputData {
  type: string;
  name: string;
  id: string;
  placeholder: string;
  ariaLabel: string;
  labelText: string;
}

export interface FormData {
  action: string;
  method: string;
  inputs: FormInputData[];
}

export interface LayoutData {
  viewportWidth: number;
  documentWidth: number;
  bodyWidth: number;
  hasHorizontalOverflow: boolean;
  headerCount: number;
  navCount: number;
  mainCount: number;
  footerCount: number;
  sectionCount: number;
  formCount: number;
  fontFamily: string;
  primaryTextColor: string;
  backgroundColor: string;
  visibleTextSample: string;
}

export interface WebsiteInspection {
  title: string;
  requestedUrl: string;
  finalUrl: string;
  screenshotUrl: string;
  headings: HeadingData[];
  links: LinkData[];
  buttons: ButtonData[];
  images: ImageData[];
  forms: FormData[];
  layout: LayoutData;
}

export interface AccessibilityIssue {
  title: string;
  description: string;
  severity: 'critical' | 'medium' | 'minor';
  category: 'Accessibility';
  suggestedSolution: string;
}

export interface AccessibilityResult {
  issues: AccessibilityIssue[];
  observations: string[];
  checked: {
    images: number;
    headings: number;
    buttons: number;
    inputs: number;
  };
}

export interface ResponsiveViewportResult {
  name: 'desktop' | 'tablet' | 'mobile';
  viewportWidth: number;
  viewportHeight: number;
  documentWidth: number;
  hasHorizontalOverflow: boolean;
  screenshotUrl: string;
  visibleIssues: string[];
}

export interface ResponsiveResult {
  url: string;
  viewports: ResponsiveViewportResult[];
  observations: string[];
}

export interface InspectionData {
  website?: WebsiteInspection;
  accessibility?: AccessibilityResult;
  responsive?: ResponsiveResult;
}

export type FindingSeverity = 'critical' | 'medium' | 'minor';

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
