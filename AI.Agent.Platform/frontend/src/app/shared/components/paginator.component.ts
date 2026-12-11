import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonComponent } from './button.component';

@Component({
  selector: 'app-paginator',
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="muted small">
      @if (total() > 0) { {{ from() }}–{{ to() }} of {{ total() }} } @else { 0 results }
    </span>
    <div class="actions">
      <button appButton size="sm" [disabled]="page() <= 1" (click)="pageChange.emit(page() - 1)" aria-label="Previous page">‹ Prev</button>
      <span class="small">Page {{ page() }} / {{ pages() }}</span>
      <button appButton size="sm" [disabled]="page() >= pages()" (click)="pageChange.emit(page() + 1)" aria-label="Next page">Next ›</button>
    </div>
  `,
  styles: `
    :host { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 0; flex-wrap: wrap; }
  `,
})
export class PaginatorComponent {
  readonly page = input(1);
  readonly pageSize = input(20);
  readonly total = input(0);
  readonly pageChange = output<number>();

  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / Math.max(1, this.pageSize()))));
  readonly from = computed(() => (this.total() === 0 ? 0 : (this.page() - 1) * this.pageSize() + 1));
  readonly to = computed(() => Math.min(this.total(), this.page() * this.pageSize()));
}
