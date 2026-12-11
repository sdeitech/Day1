import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HandoverBlockData, UiBlock } from '../../../core/models';
import { StatusBadgeComponent } from '../../../shared/components/badge.component';
import { dataOf } from './block-action';

@Component({
  selector: 'app-handover-block',
  imports: [StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="alert info" role="status">
      <span class="icon" aria-hidden="true">👤</span>
      <div class="grow">
        <strong>{{ block().title || 'Connecting you with a team member' }}</strong>
        <p>{{ d().message || 'A member of our team will continue this conversation shortly.' }}</p>
      </div>
      @if (d().status) { <app-status-badge [status]="d().status" /> }
    </div>
  `,
  styles: `
    :host { display: block; }
    .icon { font-size: 1.2rem; }
    p { color: var(--color-text); margin-top: 2px; }
  `,
})
export class HandoverBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<HandoverBlockData>(this.block().data));
}
