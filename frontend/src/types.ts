export type Role = "user" | "assistant";

export interface ChatMessage {
  role: Role;
  content: string;
}

export interface Doctor {
  id: number;
  name: string;
  specialty: string;
  qualification: string;
  experience_years: number;
  consultation_fee: number;
}

export interface SlotGroup {
  doctor_id: number;
  doctor_name: string;
  specialty: string;
  slots: { id: number; start: string }[];
}

export type Pending =
  | { type: "select_doctors"; prompt: string; options: Doctor[]; error: string | null }
  | { type: "select_slot"; prompt: string; options: SlotGroup[]; error: string | null }
  | { type: "patient_details"; prompt: string; error: string | null };

export interface Appointment {
  appointment_id: number;
  doctor_name: string;
  specialty: string;
  start: string;
  duration_minutes: number;
  consultation_fee: number;
  patient_name: string;
  patient_phone: string;
}

export interface ChatView {
  thread_id: string;
  messages: ChatMessage[];
  pending: Pending | null;
  appointment: Appointment | null;
}
