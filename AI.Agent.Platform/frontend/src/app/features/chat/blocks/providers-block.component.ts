import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ProviderItem, UiBlock } from '../../../core/models';
import { itemsOf } from './block-action';

@Component({
  selector: 'app-providers-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">{{ block().title || 'Providers' }}</div>
    <ul class="block-list" role="list">
      @for (p of items(); track p.id) {
        <li class="block-item provider">
          <span class="avatar" aria-hidden="true">{{ p.name.replace('Dr. ', '').charAt(0) }}</span>
          <div>
            <div class="name">{{ p.name }}</div>
            <div class="sub">{{ p.specialty }}</div>
            <div class="sub">{{ p.clinicName }}</div>
          </div>
        </li>
      }
    </ul>
  `,
  styles: `
    ul { list-style: none; margin: 0; padding: 0; }
    .provider { display: flex; gap: 10px; align-items: flex-start; }
    .avatar {
      width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0; display: grid; place-items: center;
      background: var(--color-primary-soft); color: var(--color-primary); font-weight: 700;
    }
  `,
})
export class ProvidersBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly items = computed(() => itemsOf<ProviderItem>(this.block().data));
}
