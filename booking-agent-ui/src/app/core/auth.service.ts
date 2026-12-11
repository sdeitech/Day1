import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, map, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { DevDoctor, LoginResponse } from './models';

interface Session {
  token: string;
  userId: string;
  displayName: string;
  expiresUtc: string;
  doctorId?: number | null;
}

const STORAGE_KEY = 'booking-agent.session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  constructor(private readonly http: HttpClient, private readonly router: Router) {}

  /**
   * Development sign-in. Replace with the real identity provider flow in production.
   * Pass a doctorId to sign in as that demo doctor; the server decides what that account may do.
   */
  login(displayName: string, doctorId?: number): Observable<LoginResponse> {
    const body = doctorId === undefined ? { displayName } : { displayName, doctorId };
    return this.http.post<LoginResponse>(`${environment.apiUrl}/api/auth/dev-login`, body).pipe(
      tap(res =>
        this.save({
          token: res.token,
          userId: res.userId,
          displayName,
          expiresUtc: res.expiresUtc,
          doctorId: typeof res.doctorId === 'number' ? res.doctorId : null
        })
      )
    );
  }

  /** Development only: the demo doctors offered on the sign-in screen. Anything malformed is dropped. */
  devDoctors(): Observable<DevDoctor[]> {
    return this.http.get<unknown>(`${environment.apiUrl}/api/auth/dev-doctors`).pipe(
      map(body =>
        (Array.isArray(body) ? body : []).filter(
          (d): d is DevDoctor =>
            !!d &&
            typeof (d as DevDoctor).id === 'number' &&
            typeof (d as DevDoctor).name === 'string' &&
            typeof (d as DevDoctor).specialty === 'string' &&
            typeof (d as DevDoctor).clinic === 'string'
        )
      )
    );
  }

  logout(redirect = true): void {
    sessionStorage.removeItem(STORAGE_KEY);
    if (redirect) {
      void this.router.navigate(['/login']);
    }
  }

  get token(): string | null {
    return this.read()?.token ?? null;
  }

  get userId(): string | null {
    return this.read()?.userId ?? null;
  }

  get displayName(): string {
    return this.read()?.displayName ?? '';
  }

  /** Id of the doctor this session belongs to, or null. A UI hint only: the API checks the account on every call. */
  get doctorId(): number | null {
    const id = this.read()?.doctorId;
    return typeof id === 'number' ? id : null;
  }

  get isDoctor(): boolean {
    return this.isLoggedIn() && this.doctorId !== null;
  }

  isLoggedIn(): boolean {
    const session = this.read();
    return !!session && new Date(session.expiresUtc).getTime() > Date.now();
  }

  private save(session: Session): void {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  }

  private read(): Session | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Session) : null;
    } catch {
      // Corrupt storage: treat as signed out and clear it.
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
  }
}
