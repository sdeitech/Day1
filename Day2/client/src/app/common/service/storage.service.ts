import { Injectable } from '@angular/core';

/** JSON wrapper around localStorage; every key is prefixed so it never clashes with other apps. */
@Injectable({ providedIn: 'root' })
export class StorageService {
  private readonly prefix = 'intake-agent.';

  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(this.prefix + key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown): void {
    localStorage.setItem(this.prefix + key, JSON.stringify(value));
  }
}
