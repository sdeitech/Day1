// Mirrors the JSON contract of the .NET API (camelCase).

export interface ConfirmationLine {
  label: string;
  value: string;
}

export interface PendingAction {
  id: string;
  toolName: string;
  title: string;
  lines: ConfirmationLine[];
  expiresUtc: string;
}

export interface AgentStep {
  tool: string;
  label: string;
  isError: boolean;
}

export interface AgentReply {
  /** True when the safety guardrail answered instead of the assistant. */
  isEmergency?: boolean;
  text: string | null;
  steps: AgentStep[];
  pendingAction: PendingAction | null;
}

export interface DisplayMessage {
  isEmergency?: boolean;
  role: 'user' | 'assistant';
  text: string;
  createdUtc: string;
}

export interface ConversationView {
  id: string;
  messages: DisplayMessage[];
  pendingAction: PendingAction | null;
}

export interface LoginResponse {
  token: string;
  userId: string;
  expiresUtc: string;
  /** Set when the account is a doctor, so the UI can offer the schedule screen. The server still checks every call. */
  doctorId?: number | null;
}

/** RFC 7807 problem details as returned by the API. `code` is our stable machine-readable error code. */
export interface ApiProblem {
  status?: number;
  title?: string;
  code?: string;
  /** Present on SCHEDULE_HAS_BOOKINGS. Untrusted until validated (see affectedAppointments in api-error.ts). */
  affectedAppointments?: unknown;
}

// ------------------------------------------------------------------ doctor availability

export interface DevDoctor {
  id: number;
  name: string;
  specialty: string;
  clinic: string;
}

export interface DoctorProfile {
  doctorId: number;
  name: string;
  specialty: string;
  clinic: string;
}

export type Weekday = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';

/** One working range on one weekday. Times are clinic-local "HH:mm". */
export interface WorkingHours {
  day: Weekday;
  start: string;
  end: string;
}

/** Whole days off, inclusive. Dates are "yyyy-MM-dd". */
export interface TimeOff {
  id: number;
  startDate: string;
  endDate: string;
  note: string;
}

export interface ScheduleView {
  doctorId: number;
  /** False while the clinic default grid is in use (then hours is empty). */
  isCustom: boolean;
  /** Send back as expectedVersion when saving; it detects edits made elsewhere. */
  version: number;
  slotMinutes: number;
  hours: WorkingHours[];
  timeOff: TimeOff[];
  defaultSlotTimes: string[];
  defaultWorkingDays: string[];
}

export interface SaveScheduleRequest {
  expectedVersion: number;
  slotMinutes: number;
  hours: WorkingHours[];
}

export interface AddTimeOffRequest {
  startDate: string;
  endDate: string;
  note?: string;
}

/** What a doctor sees of their own bookings: no patient identity. start is "yyyy-MM-ddTHH:mm:ss" (clinic-local). */
export interface DoctorAppointment {
  reference: string;
  start: string;
  reason: string;
}

export interface AffectedAppointment {
  reference: string;
  start: string;
}
