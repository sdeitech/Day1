import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { fieldId } from './form-logic';
import { FormSession } from './form-session';
import { ORIGINS, ORIGIN_META, Origin, SortKey, controlPathOf, confidenceLabel, exportProvenance, filterRows, methodLabel, provRows, sortRows } from './provenance';

@Component({
  selector: 'app-traceability',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './traceability.component.html',
  styleUrl: './traceability.component.scss',
})
export class TraceabilityComponent {
  readonly session = input.required<FormSession>();
  protected readonly origins = ORIGINS;
  protected readonly meta = ORIGIN_META;
  protected readonly sortKey = signal<SortKey>('field');
  protected readonly sortDir = signal<'asc' | 'desc'>('asc');
  protected readonly filter = signal<Origin | 'all'>('all');
  protected readonly status = signal('');

  protected readonly rows = computed(() => {
    const s = this.session();
    return sortRows(filterRows(provRows(s.def, s.provenance()), this.filter()), this.sortKey(), this.sortDir());
  });

  protected sortBy(k: SortKey): void {
    if (this.sortKey() === k) this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    else {
      this.sortKey.set(k);
      this.sortDir.set('asc');
    }
  }

  protected aria(k: SortKey): 'ascending' | 'descending' | 'none' {
    return this.sortKey() === k ? (this.sortDir() === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  protected onFilter(e: Event): void {
    this.filter.set((e.target as HTMLSelectElement).value as Origin | 'all');
  }

  protected lineCol(p: { line: number | null; column: number | null }): string {
    return p.line !== null && p.column !== null ? `${p.line}:${p.column}` : '—';
  }

  protected chars(p: { start: number | null; end: number | null }): string {
    return p.start !== null && p.end !== null ? `${p.start}–${p.end}` : '—';
  }

  protected method = methodLabel;
  protected conf = confidenceLabel;

  protected json(): string {
    const s = this.session();
    const turns = s.turns().map((t) => ({ id: t.id, text: t.text, source: t.source }));
    return JSON.stringify(exportProvenance(s.def, turns, s.provenance(), s.currentValues()), null, 2);
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.json());
      this.status.set('Provenance JSON copied.');
    } catch {
      this.status.set('Could not copy automatically; use Download instead.');
    }
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([this.json()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `provenance-${this.session().def.id.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.status.set('Provenance JSON downloaded.');
  }

  protected goto(path: string): void {
    const base = controlPathOf(path);
    this.session().activeField.set(base);
    document.getElementById(fieldId(base))?.focus();
  }
}
