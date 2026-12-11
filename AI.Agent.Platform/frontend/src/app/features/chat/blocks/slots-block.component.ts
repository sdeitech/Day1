import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { SlotItem, UiBlock } from '../../../core/models';
import { dayKey, formatShortDate, formatTime } from '../../../core/utils/format';
import { BlockAction, itemsOf } from './block-action';

interface SlotGroup {
  key: string;
  label: string;
  slots: (SlotItem & { time: string })[];
}

@Component({
  selector: 'app-slots-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">{{ block().title || 'Available times' }}</div>
    @for (g of groups(); track g.key) {
      <section class="group" [attr.aria-label]="g.label">
        <h4>{{ g.label }}</h4>
        <div class="chips">
          @for (s of g.slots; track s.slotId) {
            <button
              type="button"
              class="chip"
              [class.selected]="selected() === s.slotId"
              [disabled]="disabled()"
              (click)="pick(s)"
              [attr.title]="s.providerName + ' · ' + s.clinicName + (s.appointmentType ? ' · ' + s.appointmentType : '')"
              [attr.aria-label]="'Choose ' + s.time + ' on ' + g.label + ' with ' + s.providerName"
            >
              <span class="time">{{ s.time }}</span>
              <span class="who">{{ s.providerName }}</span>
            </button>
          }
        </div>
      </section>
    } @empty {
      <p class="muted small">No available slots.</p>
    }
  `,
  styles: `
    .group + .group { margin-top: 12px; }
    h4 { font-size: 0.8rem; font-weight: 600; margin-bottom: 6px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip {
      display: inline-flex; flex-direction: column; align-items: flex-start; gap: 0;
      padding: 6px 12px; border-radius: var(--radius); cursor: pointer;
      border: 1px solid var(--color-border-strong); background: var(--color-surface);
      font: inherit; color: var(--color-text);
      transition: border-color var(--transition), background var(--transition);
    }
    .chip:hover:not(:disabled) { border-color: var(--color-primary); background: var(--color-primary-soft); }
    .chip.selected { border-color: var(--color-primary); background: var(--color-primary); color: #fff; }
    .chip.selected .who { color: rgba(255,255,255,0.85); }
    .chip:disabled { opacity: 0.6; cursor: not-allowed; }
    .time { font-weight: 600; font-size: 0.85rem; }
    .who { font-size: 0.7rem; color: var(--color-text-muted); }
  `,
})
export class SlotsBlockComponent {
  readonly block = input.required<UiBlock>();
  readonly disabled = input(false);
  readonly action = output<BlockAction>();
  protected readonly selected = signal<string | null>(null);

  protected readonly groups = computed<SlotGroup[]>(() => {
    const items = itemsOf<SlotItem>(this.block().data)
      .filter((s) => !!s?.slotId)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const map = new Map<string, SlotGroup>();
    for (const s of items) {
      const key = dayKey(s.start);
      let g = map.get(key);
      if (!g) {
        g = { key, label: formatShortDate(s.start) || 'Other', slots: [] };
        map.set(key, g);
      }
      g.slots.push({ ...s, time: formatTime(s.start) });
    }
    return [...map.values()];
  });

  protected pick(slot: SlotItem & { time: string }): void {
    this.selected.set(slot.slotId);
    const text = `I'd like the ${slot.time} slot on ${formatShortDate(slot.start)} with ${slot.providerName} (slot id ${slot.slotId})`;
    this.action.emit({ kind: 'send', text });
  }
}
