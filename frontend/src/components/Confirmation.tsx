import { formatSlot } from "../api";
import type { Appointment } from "../types";

export default function Confirmation({ appt, onNew }: { appt: Appointment; onNew: () => void }) {
  return (
    <div className="widget confirmation">
      <h3>Appointment confirmed</h3>
      <dl>
        <dt>Booking ID</dt><dd>#{appt.appointment_id}</dd>
        <dt>Doctor</dt><dd>{appt.doctor_name} ({appt.specialty})</dd>
        <dt>When</dt><dd>{formatSlot(appt.start)} · {appt.duration_minutes} min</dd>
        <dt>Fee</dt><dd>₹{appt.consultation_fee}</dd>
        <dt>Patient</dt><dd>{appt.patient_name} · {appt.patient_phone}</dd>
      </dl>
      <button className="primary" onClick={onNew}>Book another appointment</button>
    </div>
  );
}
