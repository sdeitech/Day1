import { Component, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { mergeUnique } from './form-logic';
import { OriginBadgeComponent } from './origin-badge.component';
import { Provenance } from './provenance';

/** Editable list of short strings backed by a FormControl<string[]>. */
@Component({
  selector: 'app-chip-list',
  imports: [OriginBadgeComponent],
  template: `
    <ul class="chips" [attr.aria-label]="label() + ' items'">
      @for (item of control().value; track item; let i = $index) {
        <li class="chip">
          <span>{{ item }}</span>
          <app-origin-badge [prov]="provenance()[basePath() + '[' + i + ']']" [compact]="true" />
          <button type="button" class="x" [attr.aria-label]="'Remove ' + item" (click)="remove(item)">&times;</button>
        </li>
      } @empty {
        <li class="none">None added</li>
      }
    </ul>
    <div class="add">
      <input
        #box
        type="text"
        class="in"
        [id]="inputId()"
        [attr.aria-label]="'Add to ' + label()"
        [attr.aria-describedby]="describedBy()"
        [placeholder]="placeholder()"
        autocomplete="off"
        (keydown.enter)="$event.preventDefault(); add(box)"
      />
      <button type="button" class="btn small" (click)="add(box)">Add</button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .chips { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; gap: 6px; border-radius: 999px; background: var(--primary-soft); color: var(--primary-text); font-size: 0.9rem; }
    .none { color: var(--muted); font-size: 0.85rem; }
    .x { border: 0; background: transparent; color: inherit; font-size: 1.1rem; line-height: 1; min-width: 28px; min-height: 28px; border-radius: 50%; cursor: pointer; }
    .x:hover { background: color-mix(in srgb, currentColor 15%, transparent); }
    .add { display: flex; gap: 8px; }
    .in { flex: 1; min-width: 0; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit; min-height: 44px; }
  `,
})
export class ChipListComponent {
  readonly control = input.required<FormControl<string[]>>();
  readonly label = input.required<string>();
  readonly inputId = input.required<string>();
  readonly placeholder = input('');
  /** Provenance map and list path, e.g. "history", so each item shows its origin. */
  readonly provenance = input<Record<string, Provenance>>({});
  readonly basePath = input('');
  readonly describedBy = input<string | null>(null);
  /** Emits after the user adds or removes an item. */
  readonly edited = output<void>();

  add(box: HTMLInputElement): void {
    const parts = box.value.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    this.set(mergeUnique(this.control().value, parts));
    box.value = '';
  }

  remove(item: string): void {
    this.set(this.control().value.filter((x) => x !== item));
  }


  private set(v: string[]): void {
    const c = this.control();
    c.setValue(v);
    c.markAsDirty();
    this.edited.emit();
  }
}
