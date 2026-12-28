export interface Appointment {
  id: string;
  title: string;
  attendeeName: string;
  /** YYYY-MM-DD (IST calendar date) */
  date: string;
  /** HH:mm, 24-hour IST */
  timeSlot: string;
  notes?: string;
  createdAt: string;
}

export type NewAppointment = Omit<Appointment, 'id' | 'createdAt'>;
