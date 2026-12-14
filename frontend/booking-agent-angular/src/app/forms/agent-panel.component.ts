import { DatePipe, JsonPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { fieldId, pathLabel, splitHighlight } from './form-logic';
import { FormSession } from './form-session';
import { PIPELINE_STEPS } from './forms.models';
import { LOW_CONFIDENCE, ORIGINS, ORIGIN_META, Provenance, confidenceLabel, controlPathOf, lowConfidence, originCounts, provLabel } from './provenance';
import { SourceViewerComponent } from './source-viewer.component';
import { TraceabilityComponent } from './traceability.component';

type RawTab = 'patch' | 'values' | 'issues';

@Component({
  selector: 'app-agent-panel',
  imports: [DatePipe, JsonPipe, SourceViewerComponent, TraceabilityComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './agent-panel.component.html',
  styleUrl: './agent-panel.component.scss',
})
export class AgentPanelComponent {
  readonly session = input.required<FormSession>();
  protected readonly origins = ORIGINS;
  protected readonly meta = ORIGIN_META;
  protected readonly views = [
    { id: 'overview', label: 'Overview' },
    { id: 'source', label: 'Source transcript' },
    { id: 'trace', label: 'Traceability' },
  ] as const;
  protected readonly view = signal<'overview' | 'source' | 'trace'>('overview');
  protected readonly counts = computed(() => originCounts(this.session().provenance()));
  protected readonly lowConf = computed(() => lowConfidence(this.session().provenance(), LOW_CONFIDENCE));
  protected readonly rawTab = signal<RawTab>('patch');
  protected readonly rawTabs: readonly RawTab[] = ['patch', 'values', 'issues'];

  protected readonly steps = computed(() => {
    const got = this.session().last()?.steps ?? [];
    const known = PIPELINE_STEPS.map((name) => ({ name, step: got.find((s) => s.name === name) ?? null }));
    const extra = got.filter((s) => !PIPELINE_STEPS.includes(s.name as never)).map((s) => ({ name: s.name, step: s }));
    return [...known, ...extra];
  });
  protected readonly totalMs = computed(() => (this.session().last()?.steps ?? []).reduce((a, s) => a + (s.ms || 0), 0));

  protected readonly evidenceList = computed(() => {
    const s = this.session();
    return Object.entries(s.evidence()).map(([path, e]) => ({ path, label: pathLabel(s.def, path), quote: e.quote, turnId: e.turnId }));
  });

  protected readonly raw = computed(() => {
    const s = this.session();
    const last = s.last();
    if (!last) return null;
    switch (this.rawTab()) {
      case 'patch':
        return last.patch;
      case 'values':
        return last.values;
      default:
        return last.issues;
    }
  });

  protected segments(turnId: number, text: string) {
    const s = this.session();
    const active = s.activeField();
    const ev = active ? s.evidence()[active] : null;
    return splitHighlight(text, ev && ev.turnId === turnId ? ev.quote : null);
  }

  protected label(path: string): string {
    return provLabel(this.session().def, path);
  }

  protected pct(p: Provenance): string {
    return confidenceLabel(p);
  }

  protected goto(path: string): void {
    const base = controlPathOf(path);
    this.session().activeField.set(base);
    this.focusField(base);
  }

  protected viewKey(e: KeyboardEvent): void {
    const ids = this.views.map((v) => v.id);
    const i = ids.indexOf(this.view());
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = ids[(n + ids.length) % ids.length];
    this.view.set(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`#av-tab-${next}`)?.focus();
  }

  protected pick(path: string): void {
    const s = this.session();
    s.activeField.set(s.activeField() === path ? null : path);
  }

  protected tabKey(e: KeyboardEvent): void {
    const i = this.rawTabs.indexOf(this.rawTab());
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = this.rawTabs[(n + this.rawTabs.length) % this.rawTabs.length];
    this.rawTab.set(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`#raw-tab-${next}`)?.focus();
  }

  protected focusField(path: string): void {
    document.getElementById(fieldId(path))?.focus();
  }
}
