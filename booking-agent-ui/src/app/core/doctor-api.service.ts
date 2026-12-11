import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { AddTimeOffRequest, DoctorAppointment, DoctorProfile, SaveScheduleRequest, ScheduleView, TimeOff } from './models';

/** Ordinary CRUD calls: much faster than an AI turn, so a short timeout surfaces a stuck request quickly. */
const DOCTOR_TIMEOUT_MS = 30_000;

/** A doctor managing their own availability. Which doctor is decided by the server from the sign-in, never by the client. */
@Injectable({ providedIn: 'root' })
export class DoctorApiService {
  private readonly base = `${environment.apiUrl}/api/doctor`;

  constructor(private readonly http: HttpClient) {}

  me(): Observable<DoctorProfile> {
    return this.http.get<DoctorProfile>(`${this.base}/me`).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }

  getSchedule(): Observable<ScheduleView> {
    return this.http.get<ScheduleView>(`${this.base}/schedule`).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }

  saveSchedule(request: SaveScheduleRequest): Observable<ScheduleView> {
    return this.http.put<ScheduleView>(`${this.base}/schedule`, request).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }

  addTimeOff(request: AddTimeOffRequest): Observable<TimeOff> {
    return this.http.post<TimeOff>(`${this.base}/time-off`, request).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }

  removeTimeOff(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/time-off/${id}`).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }

  appointments(): Observable<DoctorAppointment[]> {
    return this.http.get<DoctorAppointment[]>(`${this.base}/appointments`).pipe(timeout(DOCTOR_TIMEOUT_MS));
  }
}
