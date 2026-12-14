import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { FieldDef } from '../../../common/models/config.interface';

/** A list of short items (history, investigations) shown as removable chips. */
@Component({
  selector: 'app-list-field',
  standalone: true,
  imports: [IconComponent],
  template: `
    <div class="chips">
      @for (item of items(); track $index) {
        <span class="chip">
          {{ item }}
          <button type="button" (click)="remove($index)" [attr.aria-label]="'Remove ' + item"><app-icon name="x" size="sm" /></button>
        </span>
      }
      <input
        #box
        type="text"
        [placeholder]="def().placeholder ?? 'Add item'"
        (keydown.enter)="add(box); $event.preventDefault()"
        (blur)="add(box)"
        [attr.aria-label]="def().placeholder ?? 'Add item'"
      />
    </div>
  `,
  styles: `
    .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 2px; }
    .chip {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 4px 4px 10px; border-radius: 99px; font-size: 13.5px;
      background: var(--surface-3); border: 1px solid var(--border);
      animation: rise 0.2s var(--ease);
      button { display: grid; place-items: center; width: 20px; height: 20px; border: 0; border-radius: 50%; background: transparent; color: var(--muted); padding: 0; }
      button:hover { background: var(--surface-3); color: var(--danger); }
    }
    input { flex: 1; min-width: 120px; border: 0; outline: 0; background: transparent; font-size: 13.5px; padding: 4px 2px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListFieldComponent {
  private readonly intake = inject(IntakeService);
  readonly def = input.required<FieldDef>();
  readonly path = input.required<string>();
  readonly items = computed(() => (this.intake.valueAt(this.path()) as string[] | null) ?? []);

  add(box: HTMLInputElement): void {
    const v = box.value.trim();
    box.value = '';
    if (v && !this.items().some((i) => i.toLowerCase() === v.toLowerCase())) this.intake.setValue(this.path(), [...this.items(), v]);
  }

  remove(i: number): void {
    this.intake.setValue(this.path(), this.items().filter((_, j) => j !== i));
  }
}
