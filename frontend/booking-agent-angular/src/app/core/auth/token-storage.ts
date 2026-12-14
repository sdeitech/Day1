import { Injectable } from '@angular/core';
import { UserDto } from '../models/api.models';

export interface StoredSession {
  token: string;
  expiresAtUtc: string;
  user: UserDto;
}

/** Strategy for persisting the JWT. Swap the provider to change storage (e.g. memory). */
export abstract class TokenStorage {
  abstract read(): StoredSession | null;
  abstract write(session: StoredSession): void;
  abstract clear(): void;
}

const KEY = 'ba.auth';

/** sessionStorage: cleared when the tab closes, not shared across tabs. */
@Injectable()
export class SessionTokenStorage extends TokenStorage {
  read(): StoredSession | null {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredSession;
      if (!parsed?.token || !parsed.user) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  write(session: StoredSession): void {
    sessionStorage.setItem(KEY, JSON.stringify(session));
  }
  clear(): void {
    sessionStorage.removeItem(KEY);
  }
}
