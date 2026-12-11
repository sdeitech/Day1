import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthUser, DevTokenRequest, TokenResponse } from '../models';
import { apiUrl } from '../utils/api-url';
import { silentErrors } from '../utils/http-context';

const STORAGE_KEY = 'agent-platform.session';

export interface AuthSession {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
}

/**
 * Holds the current JWT session (sessionStorage). Development sign-in uses `/api/auth/dev-token`;
 * production would plug in an OAuth 2.0 / OIDC client here.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly _session = signal<AuthSession | null>(readSession());

  readonly session = this._session.asReadonly();
  readonly user = computed(() => this._session()?.user ?? null);
  readonly isAdmin = computed(() => this.hasRole('Admin'));

  get token(): string | null {
    const s = this._session();
    if (!s) return null;
    if (isExpired(s)) {
      this.clear();
      return null;
    }
    return s.accessToken;
  }

  isAuthenticated(): boolean {
    return this.token !== null;
  }

  hasRole(role: string): boolean {
    const roles = this._session()?.user.roles ?? [];
    return roles.some((r) => r.toLowerCase() === role.toLowerCase());
  }

  async devSignIn(request: DevTokenRequest): Promise<AuthSession> {
    const response = await firstValueFrom(
      this.http.post<TokenResponse>(apiUrl('/api/auth/dev-token'), request, { context: silentErrors() }),
    );
    const session: AuthSession = {
      accessToken: response.accessToken,
      expiresAt: response.expiresAt,
      user: response.user,
    };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    this._session.set(session);
    return session;
  }

  /** Landing route for the current user. */
  homeRoute(): string {
    return this.isAdmin() ? '/admin' : '/chat';
  }

  logout(redirect = true): void {
    this.clear();
    if (redirect) {
      void this.router.navigate(['/login']);
    }
  }

  private clear(): void {
    sessionStorage.removeItem(STORAGE_KEY);
    this._session.set(null);
  }
}

function isExpired(s: AuthSession): boolean {
  const exp = Date.parse(s.expiresAt);
  return !Number.isNaN(exp) && exp <= Date.now();
}

function readSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.accessToken || !parsed.user || isExpired(parsed)) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
