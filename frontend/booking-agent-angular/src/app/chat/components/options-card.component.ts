import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { OptionsPayload, UiOptionItem } from '../../core/models/api.models';
import { MoneyPipe } from '../../shared/pipes/money.pipe';

@Component({
  selector: 'app-options-card',
  imports: [MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" [attr.aria-label]="payload().title">
      <h3>{{ payload().title }}</h3>
      @if (payload().selectable) {
        <ul class="chips">
          @for (item of payload().items; track item.id) {
            <li>
              <button type="button" class="option" [disabled]="!active()" (click)="select.emit(item)">
                <span class="t">{{ item.title }}</span>
                @if (item.subtitle) {
                  <span class="s">{{ item.subtitle }}</span>
                }
                @if (item.meta) {
                  <span class="m">{{ item.meta }}</span>
                }
                @if (item.price !== null && item.price !== undefined && item.price !== '') {
                  <span class="p">{{ item.price | money }}</span>
                }
              </button>
            </li>
          }
        </ul>
        @if (!active()) {
          <p class="hint">These options are from earlier in the conversation.</p>
        }
      } @else {
        <ul class="list">
          @for (item of payload().items; track item.id) {
            <li>
              <div class="row">
                <div>
                  <div class="t">{{ item.title }}</div>
                  @if (item.subtitle) {
                    <div class="s">{{ item.subtitle }}</div>
                  }
                  @if (item.meta) {
                    <div class="m">{{ item.meta }}</div>
                  }
                </div>
                <div class="side">
                  @if (item.price !== null && item.price !== undefined && item.price !== '') {
                    <span class="p">{{ item.price | money }}</span>
                  }
                  <button type="button" class="btn small" (click)="add.emit(item)" [attr.aria-label]="'Add ' + item.title + ' to message'">
                    Add to message
                  </button>
                </div>
              </div>
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .card { margin-top: 8px; }
    h3 { margin: 0 0 8px; font-size: 0.95rem; }
    ul { list-style: none; margin: 0; padding: 0; }
    .chips { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; }
    .option { width: 100%; text-align: left; display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; font: inherit; min-height: 44px; }
    .option:hover:not(:disabled) { border-color: var(--primary); background: var(--primary-soft); }
    .option:disabled { opacity: 0.6; cursor: default; }
    .t { font-weight: 600; }
    .s, .m, .hint { color: var(--muted); font-size: 0.85rem; }
    .p { font-weight: 600; }
    .list li { border-top: 1px solid var(--border); padding: 8px 0; }
    .row { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
    .side { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    .small { padding: 4px 10px; min-height: 32px; font-size: 0.85rem; }
  `,
})
export class OptionsCardComponent {
  readonly payload = input.required<OptionsPayload>();
  readonly active = input(false);
  readonly select = output<UiOptionItem>();
  readonly add = output<UiOptionItem>();
}
