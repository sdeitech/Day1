import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { FieldDef } from '../../../common/models/config.interface';
import { isEmpty, isUnder } from '../../../common/utils/path.util';
import { ListFieldComponent } from '../list-field/list-field.component';
import { sourceLabel, timeChip } from '../../../common/utils/source.util';
import { TableFieldComponent } from '../table-field/table-field.component';

/**
 * One field of the record: its editor, its status (missing / wrong / to confirm / filled),
 * the words it was taken from, and any suggestion from the agent.
 */
@Component({
  selector: 'app-field',
  standalone: true,
  imports: [IconComponent, ListFieldComponent, TableFieldComponent],
  templateUrl: './field.component.html',
  styleUrl: './field.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.wide]': "def().span === 2 || def().type === 'table' || def().type === 'list'", '[attr.id]': "'f-' + path()" },
})
export class FieldComponent {
  readonly intake = inject(IntakeService);
  readonly def = input.required<FieldDef>();
  /** Path of this field in the record, e.g. "age" or "vitals". */
  readonly path = input.required<string>();

  readonly value = computed(() => this.intake.valueAt(this.path()));
  readonly issue = computed(() => this.intake.issueAt().get(this.path()));
  /** For groups: the worst issue among the sub-fields. */
  readonly groupIssue = computed(() => {
    if (this.def().type !== 'group') return undefined;
    return [...this.intake.issueAt().entries()].find(([k]) => isUnder(k, this.path()) && k !== this.path())?.[1];
  });
  readonly evidence = computed(() => {
    const p = this.path();
    const prov = this.intake.provenanceAt();
    if (this.def().type === 'group') return (this.def().fields ?? []).map((s) => prov.get(`${p}.${s.key}`)).find(Boolean);
    return prov.get(p) ?? this.intake.evidenceAt().get(p);
  });
  /** The quote, unless it just repeats the value ("Pune" under Pune). */
  readonly quote = computed(() => {
    const e = this.evidence();
    const squash = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return e && (e.inferred || !e.source?.verified || squash(e.source?.text ?? e.quote) !== squash(this.value())) ? e : undefined;
  });
  readonly sourceLabel = sourceLabel;
  readonly timeChip = timeChip;
  readonly suggestion = computed(() => this.intake.suggestionAt().get(this.path()));
  readonly flash = computed(() => this.intake.justChanged().has(this.path().split(/[.[]/)[0]!));
  readonly edited = computed(() => this.intake.edited().has(this.path()));

  readonly status = computed<'missing' | 'error' | 'warning' | 'ok' | 'empty'>(() => {
    const i = this.issue() ?? this.groupIssue();
    if (i) return i.level;
    return isEmpty(this.value()) ? 'empty' : 'ok';
  });

  set(raw: string): void {
    const d = this.def();
    let v: unknown = raw.trim() === '' ? null : raw;
    if (v !== null && (d.type === 'integer' || d.type === 'number')) {
      const n = Number(raw);
      v = Number.isFinite(n) ? (d.type === 'integer' ? Math.round(n) : n) : raw;
    }
    this.intake.setValue(this.path(), v);
  }

  setBool(v: boolean): void {
    this.intake.setValue(this.path(), this.value() === v ? null : v); // click again to clear
  }

  str(v: unknown): string {
    return v === null || v === undefined ? '' : String(v);
  }
}
