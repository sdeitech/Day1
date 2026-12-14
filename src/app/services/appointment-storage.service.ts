import { Injectable, computed, signal } from '@angular/core';
import {
  Appointment,
  BookAppointmentInput,
  ChatMessage,
  GeminiContent,
} from '../models/agent.models';

const APPOINTMENTS_STORAGE_KEY = 'india_ai_agent_appointments_v1';
const CHAT_MESSAGES_STORAGE_KEY = 'india_ai_agent_chat_messages_v1';
const LLM_HISTORY_STORAGE_KEY = 'india_ai_agent_llm_history_v1';

@Injectable({
  providedIn: 'root',
})
export class AppointmentStorageService {
  private readonly _appointments = signal<Appointment[]>(
    this.readJson<Appointment[]>(APPOINTMENTS_STORAGE_KEY, [])
  );

  /** Live read-only signal of all stored appointments. */
  readonly appointments = this._appointments.asReadonly();

  /** Appointments sorted chronologically by date and time slot. */
  readonly sortedAppointments = computed(() =>
    [...this._appointments()].sort((a, b) => {
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) {
        return dateCompare;
      }
      return a.timeSlot.localeCompare(b.timeSlot);
    })
  );

  getAppointments(date?: string): Appointment[] {
    const all = this.readJson<Appointment[]>(APPOINTMENTS_STORAGE_KEY, []);
    this._appointments.set(all);

    const normalizedDate = date?.trim();
    if (!normalizedDate) {
      return all;
    }

    return all.filter((appt) => appt.date.trim() === normalizedDate);
  }

  bookAppointment(input: BookAppointmentInput): {
    booked: boolean;
    appointment?: Appointment;
    conflict?: Appointment;
  } {
    const current = this.readJson<Appointment[]>(APPOINTMENTS_STORAGE_KEY, []);
    const normalizedDate = input.date.trim();
    const normalizedSlot = this.normalizeTimeSlot(input.timeSlot);

    const conflict = current.find(
      (appt) =>
        appt.date.trim() === normalizedDate &&
        this.normalizeTimeSlot(appt.timeSlot) === normalizedSlot
    );

    if (conflict) {
      this._appointments.set(current);
      return { booked: false, conflict };
    }

    const newAppointment: Appointment = {
      id: this.generateId(),
      title: input.title.trim(),
      attendeeName: input.attendeeName.trim(),
      date: normalizedDate,
      timeSlot: input.timeSlot.trim(),
      notes: input.notes?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };

    const updated = [...current, newAppointment];
    this.writeJson(APPOINTMENTS_STORAGE_KEY, updated);
    this._appointments.set(updated);

    return { booked: true, appointment: newAppointment };
  }

  deleteAppointment(id: string): void {
    const current = this.readJson<Appointment[]>(APPOINTMENTS_STORAGE_KEY, []);
    const updated = current.filter((appt) => appt.id !== id);
    this.writeJson(APPOINTMENTS_STORAGE_KEY, updated);
    this._appointments.set(updated);
  }

  clearAppointments(): void {
    this.writeJson(APPOINTMENTS_STORAGE_KEY, []);
    this._appointments.set([]);
  }

  loadChatMessages(): ChatMessage[] {
    return this.readJson<ChatMessage[]>(CHAT_MESSAGES_STORAGE_KEY, []);
  }

  saveChatMessages(messages: ChatMessage[]): void {
    this.writeJson(CHAT_MESSAGES_STORAGE_KEY, messages);
  }

  loadLlmHistory(): GeminiContent[] {
    return this.readJson<GeminiContent[]>(LLM_HISTORY_STORAGE_KEY, []);
  }

  saveLlmHistory(history: GeminiContent[]): void {
    this.writeJson(LLM_HISTORY_STORAGE_KEY, history);
  }

  clearChatHistory(): void {
    this.writeJson(CHAT_MESSAGES_STORAGE_KEY, []);
    this.writeJson(LLM_HISTORY_STORAGE_KEY, []);
  }

  private normalizeTimeSlot(slot: string): string {
    return slot.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  private generateId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `apt-${crypto.randomUUID().slice(0, 8)}`;
    }
    return `apt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  private readJson<T>(key: string, fallback: T): T {
    try {
      if (typeof localStorage === 'undefined') {
        return fallback;
      }
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }

  private writeJson<T>(key: string, value: T): void {
    try {
      if (typeof localStorage === 'undefined') {
        return;
      }
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors cleanly in browser-only mode
    }
  }
}
