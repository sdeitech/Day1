import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { apiUrl } from '../core/config/app-config';
import {
  AppointmentDto,
  AvailabilityRequest,
  ClinicAvailabilityResponse,
  CreateAppointmentRequest,
  DoctorDto,
  ServiceSummaryDto,
} from '../core/models/api.models';

@Injectable({ providedIn: 'root' })
export class AppointmentsService {
  private readonly http = inject(HttpClient);

  list(upcoming: boolean): Observable<AppointmentDto[]> {
    const params = new HttpParams().set('upcoming', upcoming);
    return this.http.get<AppointmentDto[]>(apiUrl('/api/appointments'), { params });
  }

  get(id: string): Observable<AppointmentDto> {
    return this.http.get<AppointmentDto>(apiUrl(`/api/appointments/${id}`));
  }

  /** The Idempotency-Key is generated once per form submission attempt by the caller. */
  create(req: CreateAppointmentRequest, idempotencyKey: string): Observable<AppointmentDto> {
    return this.http.post<AppointmentDto>(apiUrl('/api/appointments'), req, {
      headers: new HttpHeaders({ 'Idempotency-Key': idempotencyKey }),
    });
  }

  reschedule(id: string, newStartUtc: string): Observable<AppointmentDto> {
    return this.http.put<AppointmentDto>(apiUrl(`/api/appointments/${id}`), { newStartUtc });
  }

  cancel(id: string): Observable<AppointmentDto> {
    return this.http.delete<AppointmentDto>(apiUrl(`/api/appointments/${id}`));
  }

  searchSlots(req: AvailabilityRequest): Observable<ClinicAvailabilityResponse> {
    return this.http.post<ClinicAvailabilityResponse>(apiUrl('/api/availability/search'), req);
  }

  services(): Observable<ServiceSummaryDto[]> {
    return this.http.get<ServiceSummaryDto[]>(apiUrl('/api/catalog/services'));
  }

  doctors(specialty: string): Observable<DoctorDto[]> {
    const params = new HttpParams().set('specialty', specialty);
    return this.http.get<DoctorDto[]>(apiUrl('/api/catalog/doctors'), { params });
  }
}
