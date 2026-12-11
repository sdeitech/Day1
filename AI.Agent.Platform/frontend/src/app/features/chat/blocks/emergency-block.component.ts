import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { EmergencyBlockData, UiBlock } from '../../../core/models';
import { dataOf } from './block-action';

@Component({
  selector: 'app-emergency-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="emergency" role="alert">
      <span class="icon" aria-hidden="true">⚠</span>
      <div class="grow">
        <strong>{{ block().title || 'This may be an emergency' }}</strong>
        <p>{{ d().message }}</p>
      </div>
      @if (d().phone) {
        <a class="call" [href]="'tel:' + telHref()">Call {{ d().phone }}</a>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .emergency {
      display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
      padding: 14px 16px; border-radius: var(--radius);
      background: var(--color-danger); color: #fff; box-shadow: 0 4px 14px rgba(220, 38, 38, 0.35);
    }
    .icon { font-size: 1.8rem; line-height: 1; }
    strong { font-size: 1rem; }
    p { opacity: 0.95; white-space: pre-line; }
    .call {
      background: #fff; color: var(--color-danger); font-weight: 800; font-size: 1.05rem;
      padding: 10px 16px; border-radius: var(--radius); text-decoration: none !important; white-space: nowrap;
    }
    .call:hover { background: #fee2e2; }
  `,
})
export class EmergencyBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<EmergencyBlockData>(this.block().data));
  protected readonly telHref = computed(() => (this.d().phone ?? '').replace(/[^\d+]/g, ''));
}
