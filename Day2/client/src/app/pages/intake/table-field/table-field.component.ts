import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { FieldDef } from '../../../common/models/config.interface';
import { isUnder } from '../../../common/utils/path.util';
import { sourceLabel, timeChip } from '../../../common/utils/source.util';

type Row = Record<string, unknown>;

/** Rows of structured items (medications): each column editable, missing cells highlighted. */
@Component({
  selector: 'app-table-field',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './table-field.component.html',
  styleUrl: './table-field.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TableFieldComponent {
  readonly intake = inject(IntakeService);
  readonly def = input.required<FieldDef>();
  readonly path = input.required<string>();

  readonly rows = computed(() => (this.intake.valueAt(this.path()) as Row[] | null) ?? []);
  readonly cols = computed(() => this.def().fields ?? []);

  cellPath(i: number, key: string): string {
    return `${this.path()}[${i}].${key}`;
  }

  issue(i: number, key: string) {
    return this.intake.issueAt().get(this.cellPath(i, key));
  }

  /** The words a row was taken from (first quote found for any of its cells). */
  quote(i: number) {
    const prefix = `${this.path()}[${i}]`;
    return this.intake.provenanceAt().get(prefix) ?? this.intake.evidence().find((e) => isUnder(e.field, prefix));
  }

  readonly sourceLabel = sourceLabel;
  readonly timeChip = timeChip;

  str(v: unknown): string {
    return v === null || v === undefined ? '' : String(v);
  }

  set(i: number, col: FieldDef, raw: string): void {
    this.intake.setValue(this.cellPath(i, col.key), raw.trim() === '' ? null : raw);
  }

  add(): void {
    const blank = Object.fromEntries(this.cols().map((c) => [c.key, c.key === 'action' ? 'start' : null]));
    this.intake.setValue(this.path(), [...this.rows(), blank]);
    queueMicrotask(() => document.getElementById(`in-${this.cellPath(this.rows().length - 1, this.cols()[0]!.key)}`)?.focus());
  }

  remove(i: number): void {
    this.intake.setValue(this.path(), this.rows().filter((_, j) => j !== i));
  }
}
