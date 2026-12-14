import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-loading',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span><span>{{ label() }}</span></div>`,
  styles: `
    .loading { display: flex; align-items: center; gap: 10px; padding: 24px; justify-content: center; color: var(--muted); }
    .spinner { width: 20px; height: 20px; border: 3px solid var(--border); border-top-color: var(--primary); border-radius: 50%; animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 3s; } }
  `,
})
export class LoadingComponent {
  readonly label = input('Loading...');
}
