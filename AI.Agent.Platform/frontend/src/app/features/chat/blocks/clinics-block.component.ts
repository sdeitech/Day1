import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ClinicItem, UiBlock } from '../../../core/models';
import { itemsOf } from './block-action';

@Component({
  selector: 'app-clinics-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">{{ block().title || 'Clinics' }}</div>
    <ul class="block-list" role="list">
      @for (c of items(); track c.id) {
        <li class="block-item">
          <div class="name">🏥 {{ c.name }}</div>
          <div class="sub">{{ c.address }}</div>
        </li>
      }
    </ul>
  `,
  styles: `ul { list-style: none; margin: 0; padding: 0; }`,
})
export class ClinicsBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly items = computed(() => itemsOf<ClinicItem>(this.block().data));
}
