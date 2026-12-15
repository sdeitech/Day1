export interface KbUser {
  id: number;
  name: string;
  role: string;
  organization: string;
  domain: 'HSS' | 'ESS';
}

export interface KbMe {
  id: number;
  name: string;
  role: string;
  organization: string;
  domain: 'HSS' | 'ESS';
  scope: Array<string | { id: number; name: string; mrn: string; dateOfBirth: string }>;
  suggestedQuestions: string[];
}

export interface KbSource {
  id: string;
  documentId: number;
  documentType: string;
  title: string;
  documentDate: string;
  patientName?: string | null;
  section: number;
  relevantContent: string;
  sourceUrl: string;
}

export interface KbDataPoint {
  parameter: string;
  value: string;
  date: string;
  sourceId: string;
  documentId: number;
  documentType: string;
  patient?: string | null;
}

export interface KbOption {
  patientId: number;
  label: string;
}

export interface KbResponse {
  status: 'SUCCESS' | 'PARTIAL' | 'NOT_AVAILABLE' | 'CLARIFICATION_NEEDED';
  query: string;
  domain: string;
  organization: string;
  patientId?: number | null;
  patientName?: string | null;
  understanding: {
    intent: string;
    parameters: string[];
    dateRange?: string | null;
    responseType: string;
    patientResolution: string;
  };
  summary: string;
  data: KbDataPoint[];
  sources: KbSource[];
  missingInformation: string[];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  clarificationOptions: KbOption[];
  engine: string;
}

export interface KbDocument {
  id: number;
  title: string;
  docType: string;
  documentDate: string;
  content: string;
  patientName?: string | null;
  patientMrn?: string | null;
  collection?: string | null;
  organization: string;
  quarantinedSections: number;
}

export interface KbAuditRow {
  id: number;
  action: string;
  query: string;
  documentIds: string;
  outcome: string;
  at: string;
}

export interface ResultCard {
  id: number;
  question: string;
  patientId?: number;
  loading: boolean;
  error?: string;
  response?: KbResponse;
}
