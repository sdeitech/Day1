import { Injectable, effect, inject, signal } from '@angular/core';
import { StorageService } from './storage.service';

export type Theme = 'dark' | 'light';

/** Light/dark theme: follows the system the first time, then remembers your choice. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly storage = inject(StorageService);
  readonly theme = signal<Theme>(this.storage.get<Theme>('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));

  constructor() {
    effect(() => {
      document.documentElement.dataset['theme'] = this.theme();
      this.storage.set('theme', this.theme());
    });
  }

  toggle(): void {
    this.theme.update((t) => (t === 'dark' ? 'light' : 'dark'));
  }
}
