import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IconComponent } from '../../../common/icon/icon.component';
import { IntakeService } from '../../../common/service/intake.service';
import { Issue } from '../../../common/models/intake.interface';
import { FieldComponent } from '../field/field.component';

/** The structured record the agent is building: progress, problems, every field, and export. */
@Component({
  selector: 'app-record-panel',
  standalone: true,
  imports: [IconComponent, FieldComponent],
  templateUrl: './record-panel.component.html',
  styleUrl: './record-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordPanelComponent {
  readonly intake = inject(IntakeService);
  readonly view = signal<'form' | 'json'>('form');
  /** JSON shown, copied and downloaded: the full document with sources, or plain values. */
  readonly jsonKind = signal<'full' | 'record'>('full');
  readonly trust = computed(() => this.intake.document()?.summary ?? null);

  readonly progress = computed(() => {
    const v = this.intake.validation();
    return v && v.required ? v.filled / v.required : 0;
  });
  /** SVG ring: circumference of r=22. */
  readonly ring = 2 * Math.PI * 22;

  readonly saveState = computed(() => {
    if (this.intake.saving()) return 'Saving…';
    if (!this.intake.savedId()) return 'Not saved yet';
    return this.intake.dirty() ? 'Unsaved changes' : 'Saved';
  });

  readonly problems = computed(() => {
    const issues = this.intake.validation()?.issues ?? [];
    const label = (i: Issue) => i.message;
    return {
      missing: issues.filter((i) => i.level === 'missing'),
      errors: issues.filter((i) => i.level === 'error'),
      warnings: issues.filter((i) => i.level === 'warning'),
      first: (level: Issue['level']) => issues.find((i) => i.level === level),
      label,
    };
  });

  /** Scrolls to (and focuses) the first field with an issue of this level. */
  jump(level: Issue['level']): void {
    const issue = this.problems().first(level);
    if (!issue) return;
    if (this.view() === 'json') this.view.set('form');
    queueMicrotask(() => {
      const top = issue.field.replace(/\[\d+\].*$/, '').split('.')[0]!;
      const el = document.getElementById('in-' + issue.field) ?? document.getElementById('f-' + top);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (document.getElementById('in-' + issue.field) as HTMLInputElement | null)?.focus({ preventScroll: true });
    });
  }
}
