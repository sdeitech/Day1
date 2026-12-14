export interface RequiredField { key: string; label: string; description: string; }

export interface Domain {
  id: number;
  name: string;
  category: string;
  systemInstructions: string;
  requiredFields: RequiredField[];
  quickPrompts: string[];
}

export interface ToolCall { name: string; arguments: string; result: string; }

export interface Booking {
  id: number;
  reference: string;
  domainId: number;
  domainName: string;
  customerName: string;
  scheduledDateTime: string;
  details: Record<string, unknown>;
  status: 'Confirmed' | 'Modified' | 'Cancelled';
  createdAt: string;
  updatedAt: string | null;
}

export interface ChatResponse {
  reply: string;
  booking: Booking | null;
  collectedFields: Record<string, string>;
  missingFields: string[];
  toolCalls: ToolCall[];
  mode: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  time: Date;
  toolCalls?: ToolCall[];
  booking?: Booking | null;
  error?: boolean;
}

export interface ChatState {
  sessionId: string;
  messages: ChatMessage[];
  collected: Record<string, string>;
  missing: string[];
}

export interface Medication { name?: string | null; dose?: string | null; frequency?: string | null; action?: 'start' | 'continue' | 'stop' | string | null; }

export interface ConsultationData {
  patient_name?: string | null;
  patient_id?: string | null;
  age?: number | null;
  sex?: string | null;
  chief_complaint?: string | null;
  duration?: string | null;
  vitals: { bp_systolic?: number | null; bp_diastolic?: number | null };
  history: string[];
  medications: Medication[];
  investigations: string[];
  diagnosis?: string | null;
  follow_up_date?: string | null;
}

export interface ExtractResponse { data: ConsultationData; missingRequired: string[]; mode: string; warning: string | null; inferred: string[]; evidence: Record<string, string[]>; }

export interface ShipmentData {
  customer_name?: string | null; company?: string | null; contact_phone?: string | null; contact_email?: string | null;
  origin_city?: string | null; origin_pincode?: string | null; destination_city?: string | null; destination_pincode?: string | null;
  commodity?: string | null; package_type?: string | null; package_count?: number | null; weight_kg?: number | null; dimensions?: string | null;
  hazardous?: boolean | null; pickup_date?: string | null; vehicle_type?: string | null; insurance_required?: boolean | null;
}

export interface ShipmentExtractResponse { data: ShipmentData; missingRequired: string[]; mode: string; warning: string | null; inferred: string[]; evidence: Record<string, string[]>; }
