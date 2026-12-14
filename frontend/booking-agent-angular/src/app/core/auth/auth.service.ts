import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, firstValueFrom, tap } from 'rxjs';
import { anonymousMode, apiUrl } from '../config/app-config';
import { AuthResponse, LoginRequest, RegisterRequest, UserDto } from '../models/api.models';
import { StoredSession, TokenStorage } from './token-storage';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly storage = inject(TokenStorage);
  private readonly router = inject(Router);

  private readonly session = signal<StoredSession | null>(this.loadValid());

  readonly user = computed<UserDto | null>(() => this.session()?.user ?? null);
  readonly isAuthenticated = computed(() => this.session() !== null);
  readonly token = computed(() => this.session()?.token ?? null);

  login(req: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(apiUrl('/api/auth/login'), req).pipe(tap((r) => this.store(r)));
  }

  register(req: RegisterRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(apiUrl('/api/auth/register'), req).pipe(tap((r) => this.store(r)));
  }

  /** Demo mode only: obtain a session for the shared demo user without credentials. */
  async ensureAnonymous(): Promise<void> {
    if (!anonymousMode() || this.isAuthenticated()) return;
    const r = await firstValueFrom(this.http.post<AuthResponse>(apiUrl('/api/auth/anonymous'), {}));
    this.store(r);
  }

  /** Explicit sign-out. */
  logout(): void {
    this.clear();
    void this.router.navigate(['/login']);
  }

  /** Called by the error interceptor on a 401: drops the token and redirects, remembering where we were. */
  handleUnauthorized(returnUrl: string): void {
    const wasAuthenticated = this.isAuthenticated();
    this.clear();
    if (anonymousMode()) { location.reload(); return; }
    if (wasAuthenticated || !this.router.url.startsWith('/login')) {
      void this.router.navigate(['/login'], { queryParams: { returnUrl, expired: '1' } });
    }
  }

  private store(r: AuthResponse): void {
    const s: StoredSession = { token: r.accessToken, expiresAtUtc: r.expiresAtUtc, user: r.user };
    this.storage.write(s);
    this.session.set(s);
  }

  private clear(): void {
    this.storage.clear();
    this.session.set(null);
  }

  private loadValid(): StoredSession | null {
    const s = this.storage.read();
    if (!s) return null;
    if (Date.parse(s.expiresAtUtc) <= Date.now()) {
      this.storage.clear();
      return null;
    }
    return s;
  }
}
