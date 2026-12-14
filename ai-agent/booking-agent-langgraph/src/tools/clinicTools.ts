import { z } from 'zod';
import type { BackendPort } from '../services/backendTypes.js';
import { readTool, type ToolRuntime } from './define.js';

const timeFilter = {
  timePreference: z.enum(['MORNING', 'AFTERNOON', 'EVENING']).optional(),
  after: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  before: z.string().regex(/^\d{2}:\d{2}$/).optional(),
};
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function clinicTools(b: BackendPort, rt: ToolRuntime) {
  return {
    getClinicServices: readTool(rt, 'GetClinicServices', 'List specialties offered by the clinics.', z.object({}), () => b.getClinicServices()),
    searchDoctors: readTool(
      rt, 'SearchDoctors', 'Search doctors by specialty and/or name.',
      z.object({ specialty: z.string().optional(), name: z.string().optional(), clinicId: z.string().optional() }),
      (i) => b.searchDoctors(i),
    ),
    getDoctorAvailability: readTool(
      rt, 'GetDoctorAvailability', 'Free slots of one doctor on a date.',
      z.object({ doctorId: z.string(), date: isoDate, ...timeFilter }),
      (i) => b.searchClinicSlots({ domain: 'CLINIC', ...i }),
    ),
    getAvailableAppointmentSlots: readTool(
      rt, 'GetAvailableAppointmentSlots', 'Free slots across doctors of a specialty on a date.',
      z.object({ specialty: z.string(), date: isoDate, ...timeFilter }),
      (i) => b.searchClinicSlots({ domain: 'CLINIC', ...i }),
    ),
    listMyAppointments: readTool(
      rt, 'ListMyAppointments', "The signed-in user's appointments.",
      z.object({ upcoming: z.boolean().default(true) }),
      (i) => b.listAppointments(i.upcoming),
    ),
  };
}
