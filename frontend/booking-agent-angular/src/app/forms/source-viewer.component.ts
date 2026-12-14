import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input } from '@angular/core';
import { fieldId } from './form-logic';
import { FormSession } from './form-session';
import { ORIGINS, ORIGIN_META, Piece, SpanInput, buildPieces, controlPathOf, describeSpan, pathMatches, pieceLines, provLabel } from './provenance';

interface TurnView {
  id: number;
  source: string;
  lines: Piece[][];
  noSource: { path: string; label: string; origin: string }[];
}

/** Cumulative source transcript: every turn with line-number gutter and origin-coloured spans. */
@Component({
  selector: 'app-source-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './source-viewer.component.html',
  styleUrl: './source-viewer.component.scss',
})
export class SourceViewerComponent {
  readonly session = input.required<FormSession>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly origins = ORIGINS;
  protected readonly meta = ORIGIN_META;

  protected readonly views = computed<TurnView[]>(() => {
    const s = this.session();
    const prov = s.provenance();
    const entries = Object.entries(prov);
    return s.turns().map((t) => {
      const spans: SpanInput[] = entries
        .filter(([, p]) => p.turn === t.id && p.start !== null && p.end !== null)
        .map(([path, p]) => ({ path, start: p.start as number, end: p.end as number, origin: p.origin }));
      const noSource = entries
        .filter(([, p]) => p.turn === t.id && (p.start === null || p.end === null))
        .map(([path, p]) => ({ path, label: provLabel(s.def, path), origin: describeSpan(p) }));
      return { id: t.id, source: t.source === 'voice' ? 'Voice' : 'Typed', lines: pieceLines(buildPieces(t.text, spans)), noSource };
    });
  });

  /** Filled values with no transcript turn (hand edits, or carried values whose turn is unknown). */
  protected readonly orphans = computed(() => {
    const s = this.session();
    const ids = new Set(s.turns().map((t) => t.id));
    return Object.entries(s.provenance())
      .filter(([, p]) => p.turn === null || !ids.has(p.turn))
      .map(([path, p]) => ({ path, label: provLabel(s.def, path), origin: p.origin }));
  });

  constructor() {
    // Scroll the viewer (not the page) to the span of the active field.
    effect(() => {
      this.session().activeField();
      this.views();
      setTimeout(() => {
        const root = this.host.nativeElement;
        const scroller = root.querySelector<HTMLElement>('.scroller');
        const el = root.querySelector<HTMLElement>('.span.active');
        if (scroller && el) scroller.scrollTop = Math.max(0, el.offsetTop - 40);
      }, 0);
    });
  }

  protected active(p: Piece): boolean {
    const a = this.session().activeField();
    return p.paths.some((x) => pathMatches(a, x));
  }

  protected title(p: Piece): string {
    const s = this.session();
    return p.paths.map((x) => `${provLabel(s.def, x)} (${ORIGIN_META[s.provenance()[x]?.origin ?? 'inferred'].label})`).join('; ');
  }

  protected focusPath(path: string): void {
    const base = controlPathOf(path);
    this.session().activeField.set(base);
    document.getElementById(fieldId(base))?.focus();
  }

  protected highlight(path: string): void {
    this.session().activeField.set(controlPathOf(path));
  }
}
