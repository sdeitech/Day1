import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { ORIGIN_META, Provenance, confidenceLabel, describeSpan, methodLabel, originDetail } from './provenance';

/** Small origin badge (icon + text) with a hover/focus/click popover explaining where a value came from. */
@Component({
  selector: 'app-origin-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (prov(); as p) {
      <span class="wrap" (mouseenter)="hover.set(true)" (mouseleave)="hover.set(false)">
        <button
          type="button"
          class="b"
          [class]="'b o-' + p.origin"
          [class.compact]="compact()"
          [attr.aria-label]="'Origin: ' + meta().label + '. Show details'"
          [attr.aria-expanded]="shown()"
          (click)="pinned.set(!pinned())"
          (focus)="focused.set(true)"
          (blur)="focused.set(false)"
          (keydown.escape)="close()"
        >
          <span aria-hidden="true">{{ meta().icon }}</span>
          <span [class.sr-only]="compact()">{{ meta().label }}</span>
        </button>
        @if (shown()) {
          <div class="pop" role="group" [attr.aria-label]="'Origin details for ' + meta().label">
            <p class="ptitle" [class]="'ptitle o-' + p.origin">{{ meta().icon }} {{ detail() }}</p>
            @if (p.quote) {
              <p class="quote">&ldquo;{{ p.quote }}&rdquo;</p>
            }
            <dl>
              <dt>Source</dt>
              <dd>{{ span() }}</dd>
              <dt>Turn</dt>
              <dd>{{ p.turn ?? 'n/a' }}</dd>
              <dt>Method</dt>
              <dd>{{ method() }}</dd>
              <dt>Confidence</dt>
              <dd [class.low]="p.confidence !== null && p.confidence < 0.6">{{ confidence() }}</dd>
              @if (p.reason) {
                <dt>Reason</dt>
                <dd>{{ p.reason }}</dd>
              }
            </dl>
          </div>
        }
      </span>
    }
  `,
  styles: `
    :host { display: inline-block; }
    .wrap { position: relative; display: inline-block; }
    .b { display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; min-height: 22px; border-radius: 999px; border: 1px solid var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); color: var(--c); font: inherit; font-size: 0.72rem; font-weight: 700; cursor: pointer; line-height: 1.4; }
    .b.compact { padding: 0 5px; min-width: 22px; justify-content: center; }
    .pop { position: absolute; z-index: 50; top: calc(100% + 4px); left: 0; width: max-content; max-width: min(320px, 80vw); padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25); font-size: 0.82rem; font-weight: 400; text-align: left; }
    .ptitle { margin: 0 0 4px; font-weight: 700; color: var(--c); }
    .quote { margin: 0 0 6px; font-style: italic; word-break: break-word; }
    dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; }
    dt { color: var(--muted); }
    dd { margin: 0; word-break: break-word; }
    .low { color: var(--danger-text); font-weight: 700; }
  `,
})
export class OriginBadgeComponent {
  readonly prov = input<Provenance | undefined | null>(null);
  readonly compact = input(false);
  protected readonly hover = signal(false);
  protected readonly focused = signal(false);
  protected readonly pinned = signal(false);
  protected readonly shown = computed(() => this.hover() || this.focused() || this.pinned());

  protected readonly meta = computed(() => ORIGIN_META[this.prov()?.origin ?? 'inferred']);
  protected readonly detail = computed(() => (this.prov() ? originDetail(this.prov() as Provenance) : ''));
  protected readonly span = computed(() => (this.prov() ? describeSpan(this.prov() as Provenance) : ''));
  protected readonly method = computed(() => (this.prov() ? methodLabel(this.prov() as Provenance) : ''));
  protected readonly confidence = computed(() => (this.prov() ? confidenceLabel(this.prov() as Provenance) : ''));

  protected close(): void {
    this.hover.set(false);
    this.focused.set(false);
    this.pinned.set(false);
  }
}
